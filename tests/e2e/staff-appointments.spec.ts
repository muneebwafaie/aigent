import { count, text, value, visible, privateHref } from './private-assertions';
import { test, expect, type Page } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

const fixtures: Awaited<ReturnType<typeof provisionCapabilityBusiness>>[] = [];
test.afterEach(async () => { for (const owner of fixtures.splice(0)) await ownerAccess(owner, false); });
const now = new Date('2030-01-07T03:30:00Z');
const hours = (open = 540, close = 1020) => Array.from({ length: 7 }, (_, i) => ({ closed: i === 0, open, close }));
const instant = (time: string, date = '2030-01-07') => Date.parse(`${date}T${time}:00+05:30`);
const paginationOpts = { numItems: 100, cursor: null };
async function prepare(page: Page, hostname: string, role: 'a' | 'b' = 'a') {
  const identity = await provisionCapabilityBusiness(await signIn(page, role)); fixtures.push(identity);
  const businessId = identity.businessId as Id<'businesses'>;
  await page.goto(`/dashboard/${businessId}`);
  await visible(page.getByRole('heading', { name: 'Capability review fixture', exact: true }));
  const client = await directClient(page);
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: false, appointments: true, forms: false } });
  const preview = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: preview.revision });
  await client.mutation(api.sites.saveHostname, { businessId, hostname });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Staff salon', description: 'Appointments', contact: 'Call 9876543210' });
  await client.mutation(api.sites.publish, { businessId });
  return { businessId, client, identity, hostname };
}

test('owner selects staff scheduling and eligible weekly hours; a mobile visitor chooses a person and keeps their private confirmation', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'staff-first.localhost');
  const settings = page.getByRole('region', { name: 'Appointment settings', exact: true });
  await settings.getByLabel('Scheduling model', { exact: true }).selectOption('staff');
  await settings.getByLabel('Start-time spacing (minutes)').fill('10');
  await settings.getByLabel('Default after-buffer (minutes)').fill('10');
  await settings.getByRole('button', { name: 'Save appointment settings', exact: true }).click();
  await visible(settings.getByText('Appointment settings saved.', { exact: true }));
  const service = page.getByRole('region', { name: 'New service', exact: true });
  await service.getByLabel('Service name').fill('Staff haircut');
  await service.getByRole('button', { name: 'Save service draft', exact: true }).click();
  const saved = page.getByRole('region', { name: 'Service: Staff haircut', exact: true });
  await saved.getByRole('button', { name: 'Publish service', exact: true }).click();
  await visible(saved.getByText('Published', { exact: true }));
  const staff = page.getByRole('region', { name: 'New bookable staff', exact: true });
  await staff.getByLabel('Staff name', { exact: true }).fill('Asha');
  await staff.getByRole('checkbox', { name: 'Staff haircut', exact: true }).check();
  await staff.getByLabel('Monday opening', { exact: true }).fill('10:00');
  await staff.getByLabel('Monday closing', { exact: true }).fill('12:00');
  await staff.getByRole('button', { name: 'Save bookable staff', exact: true }).click();
  await visible(page.getByRole('region', { name: 'Staff: Asha', exact: true }));
  await page.reload();
  await value(settings.getByLabel('Scheduling model', { exact: true }), 'staff');
  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' });
  try {
    const visitor = await visitors.newPage(); await visitor.clock.setFixedTime(now);
    await visitor.goto('http://staff-first.localhost:3000');
    await visitor.getByRole('button', { name: 'Choose Staff haircut', exact: true }).click();
    await visitor.getByLabel('Appointment date').fill('2030-01-07');
    await value(visitor.getByLabel('Choose staff', { exact: true }), '');
    await visitor.getByLabel('Choose staff', { exact: true }).selectOption({ label: 'Asha' });
    await visible(visitor.getByRole('button', { name: '11:20', exact: true }));
    await count(visitor.getByRole('button', { name: '11:30', exact: true }), 0);
    await visitor.getByRole('button', { name: '10:00', exact: true }).click();
    await visitor.getByLabel('Your name').fill('Mobile staff visitor'); await visitor.getByLabel('Phone number').fill('9876543210');
    await visitor.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
    await visible(visitor.getByRole('heading', { name: 'Appointment confirmed', exact: true }));
    await visible(visitor.getByText('Asha', { exact: true }));
    const href = await privateHref(visitor.getByRole('link', { name: 'Save your private appointment link' }));
    try { await visitor.goto(new URL(href!, visitor.url()).href); await visitor.reload(); }
    catch { throw new Error('Private staff confirmation navigation failed.'); }
    await visible(visitor.getByText('Asha', { exact: true }));
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.reload();
    await visible(page.getByRole('article', { name: 'Appointment for Mobile staff visitor', exact: true }).getByText('Asha', { exact: true }));
  } finally { await visitors.close(); }
});

async function configure(owner: Awaited<ReturnType<typeof prepare>>, overrides: Partial<Parameters<typeof owner.client.mutation<typeof api.appointments.saveSettings>>[1]> = {}) {
  await owner.client.mutation(api.appointments.saveSettings, { businessId: owner.businessId, model: 'staff', timeZone: 'Asia/Kolkata', capacity: 1,
    durationMinutes: 30, afterBufferMinutes: 10, startSpacingMinutes: 10, minimumNoticeMinutes: 60, horizonDays: 7, hours: hours(), ...overrides });
}
async function serviceFor(owner: Awaited<ReturnType<typeof prepare>>, name: string, durationMinutes = 30, afterBufferMinutes = 10) {
  const serviceId = await owner.client.mutation(api.appointments.saveService, { businessId: owner.businessId,
    details: { name, description: `${name} details`, durationMinutes, afterBufferMinutes, pricePaise: 45000 } });
  await owner.client.mutation(api.appointments.publishService, { businessId: owner.businessId, serviceId, publish: true });
  return serviceId;
}
async function staffFor(owner: Awaited<ReturnType<typeof prepare>>, name: string, serviceIds: Id<'appointmentServices'>[], staffHours = hours()) {
  return owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, name, active: true, serviceIds, hours: staffHours });
}

test('any available atomically assigns the last eligible free person across overlapping starts and protects buffers independently of capacity', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'staff-contention.localhost'); await configure(owner);
  const short = await serviceFor(owner, 'Short staff service'); const long = await serviceFor(owner, 'Long staff service', 60);
  const unrelated = await serviceFor(owner, 'Specialist service');
  const a = await staffFor(owner, 'Asha', [short, long]); const b = await staffFor(owner, 'Bela', [short, long]);
  await staffFor(owner, 'Ineligible specialist', [unrelated]);
  const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!); const another = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = { businessId: owner.businessId, hostname: owner.hostname };
  const book = (client: typeof visitor, serviceId: Id<'appointmentServices'>, time: string, visitorName: string, staffId?: Id<'appointmentStaff'>) =>
    client.action(api.appointmentLinks.book, { ...context, serviceId, startsAt: instant(time), visitorName, phone: '9876543210', staffId });
  await book(visitor, long, '10:00', 'Asha occupied', a);
  const race = await Promise.allSettled([book(visitor, short, '10:10', 'Race one'), book(another, short, '10:30', 'Race two')]);
  expect(race.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(race.filter(result => result.status === 'rejected')).toHaveLength(1);
  const loser = race.find(result => result.status === 'rejected');
  if (loser?.status === 'rejected') expect(String(loser.reason)).toMatch(/no longer available/);
  const records = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts })).page;
  expect(records).toHaveLength(2); const winner = records.find(record => record.visitorName?.startsWith('Race'))!;
  expect(winner).toMatchObject({ staffId: b, staffName: 'Bela', durationMinutes: 30, afterBufferMinutes: 10, schedulingModel: 'staff' });
  const availability = { ...context, serviceId: short, date: '2030-01-07', currentMinute: now.getTime() };
  expect(await visitor.query(api.appointments.availability, { ...availability, staffId: b })).not.toContain(winner.startsAt + 30 * 60_000);
  expect(await visitor.query(api.appointments.availability, { ...availability, staffId: b })).toContain(winner.protectedEndsAt);
  await expect(book(visitor, short, new Date(winner.startsAt + 30 * 60_000 + 330 * 60_000).toISOString().slice(11, 16), 'Inside Bela buffer', b).then(() => true)).rejects.toThrow(/no longer available/);
  // A different eligible calendar is available independently, despite shared capacity=1.
  await book(visitor, short, '12:00', 'Specific Asha', a);
  await book(another, short, '12:00', 'Any chooses Bela');
  await expect(book(visitor, short, '12:10', 'No eligible calendar').then(() => true)).rejects.toThrow(/no longer available/);
  await book(visitor, short, '12:40', 'Half-open adjacency', a);
  await expect(book(visitor, short, '09:50', 'Authoritative notice', b).then(() => true)).rejects.toThrow(/hours, notice or horizon/);
  await expect(book(visitor, short, '16:30', 'Closing protects buffer', b).then(() => true)).rejects.toThrow(/hours, notice or horizon/);
  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const storefront = await visitors.newPage(); await storefront.clock.setFixedTime(now);
    await storefront.goto('http://staff-contention.localhost:3000');
    await storefront.getByRole('button', { name: 'Choose Short staff service', exact: true }).click();
    await storefront.getByLabel('Appointment date').fill('2030-01-07');
    await text(storefront.getByLabel('Choose staff').getByRole('option'), ['Any available person', 'Asha', 'Bela']);
    await storefront.getByRole('button', { name: '14:00', exact: true }).click();
    await storefront.getByLabel('Your name').fill('Any mobile visitor'); await storefront.getByLabel('Phone number').fill('9876543210');
    await storefront.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
    await visible(storefront.getByRole('heading', { name: 'Appointment confirmed', exact: true }));
    await visible(storefront.getByText('Asha', { exact: true }));
  } finally { await visitors.close(); }
});

test('staff edits and removal preserve confirmed resource snapshots, protected intervals and explicit model-switch restrictions', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'staff-preservation.localhost'); await configure(owner);
  const serviceId = await serviceFor(owner, 'Original haircut'); const staffId = await staffFor(owner, 'Original Asha', [serviceId]);
  // A business without commitments can explicitly switch in either direction.
  await configure(owner, { model: 'capacity' });
  const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = { businessId: owner.businessId, hostname: owner.hostname };
  const input = { ...context, serviceId, startsAt: instant('10:00'), visitorName: 'Preserved visitor', phone: '9876543210' };
  await expect(visitor.action(api.appointmentLinks.book, { ...input, staffId }).then(() => true)).rejects.toThrow(/capacity scheduling/);
  await configure(owner);
  const access = await visitor.action(api.appointmentLinks.book, { ...input, staffId });
  const privateArgs = { businessId: owner.businessId, ...access };
  await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, staffId, name: 'Renamed Asha', active: true, serviceIds: [], hours: hours(720, 900) });
  expect(await visitor.query(api.appointments.privateView, privateArgs)).toMatchObject({ staffId, staffName: 'Original Asha', serviceName: 'Original haircut', durationMinutes: 30, pricePaise: 45000, startsAt: instant('10:00') });
  expect(await visitor.query(api.appointments.staffOptions, { ...context, serviceId })).toEqual({ model: 'staff', staff: [] });
  const availability = { ...context, serviceId, date: '2030-01-07', currentMinute: now.getTime(), staffId };
  expect(await visitor.query(api.appointments.availability, availability)).toEqual([]);
  await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, staffId, name: 'Renamed Asha', active: true, serviceIds: [serviceId], hours: hours() });
  await configure(owner, { model: undefined }); // Old clients cannot reset an existing model.
  expect((await owner.client.query(api.appointments.getSettings, { businessId: owner.businessId })).model).toBe('staff');
  await owner.client.mutation(api.appointments.saveService, { businessId: owner.businessId, serviceId, details: { name: 'Future haircut', description: 'Future details', durationMinutes: 10, afterBufferMinutes: 0, pricePaise: 90000 } });
  await owner.client.mutation(api.appointments.publishService, { businessId: owner.businessId, serviceId, publish: true });
  expect(await visitor.query(api.appointments.availability, availability)).not.toContain(instant('10:30'));
  expect(await visitor.query(api.appointments.availability, availability)).toContain(instant('10:40'));
  await expect(visitor.action(api.appointmentLinks.book, { ...input, startsAt: instant('10:30'), staffId }).then(() => true)).rejects.toThrow(/no longer available/);
  const futureAccess = await visitor.action(api.appointmentLinks.book, { ...input, visitorName: 'Future staff visitor', startsAt: instant('10:40'), staffId });
  expect(await visitor.query(api.appointments.privateView, { businessId: owner.businessId, ...futureAccess })).toMatchObject({ staffId, staffName: 'Renamed Asha', serviceName: 'Future haircut', durationMinutes: 10, pricePaise: 90000 });
  await owner.client.mutation(api.appointmentStaff.remove, { businessId: owner.businessId, staffId });
  expect(await visitor.query(api.appointments.availability, availability)).toEqual([]);
  await expect(visitor.action(api.appointmentLinks.book, { ...input, startsAt: instant('12:00'), staffId }).then(() => true)).rejects.toThrow(/hours, notice or horizon/);
  await expect(configure(owner, { model: 'capacity' }).then(() => true)).rejects.toThrow(/Scheduling model cannot change/);
  expect(await visitor.query(api.appointments.privateView, privateArgs)).toMatchObject({ status: 'confirmed', staffId, staffName: 'Original Asha' });
  await page.reload();
  const settings = page.getByRole('region', { name: 'Appointment settings', exact: true });
  await settings.getByLabel('Scheduling model').selectOption('capacity');
  await settings.getByRole('button', { name: 'Save appointment settings', exact: true }).click();
  await visible(settings.getByText(/Scheduling model cannot change while confirmed appointments/));
  const records = page.getByRole('article', { name: 'Appointment for Preserved visitor', exact: true });
  await visible(records.getByText('Original Asha', { exact: true }));
  await visible(records.getByText(/After-buffer: 10 minutes/));
  const visitors = await browser.newContext();
  try {
    const privatePage = await visitors.newPage();
    try { await privatePage.goto(`http://localhost:3000/appointment#${new URLSearchParams(privateArgs)}`); }
    catch { throw new Error('Private preserved staff confirmation navigation failed.'); }
    await visible(privatePage.getByText('Original Asha', { exact: true }));
  } finally { await visitors.close(); }
  // The reverse direction also cannot free capacity commitments.
  const capacityIdentity = await provisionCapabilityBusiness(owner.identity); fixtures.push(capacityIdentity);
  const capacityOwner = { ...owner, identity: capacityIdentity, businessId: capacityIdentity.businessId as Id<'businesses'>, hostname: 'staff-capacity-preservation.localhost' };
  await capacityOwner.client.mutation(api.capabilities.save, { businessId: capacityOwner.businessId, capabilities: { commerce: false, appointments: true, forms: false } });
  const preview = await capacityOwner.client.mutation(api.capabilities.preview, { businessId: capacityOwner.businessId });
  await capacityOwner.client.mutation(api.capabilities.approve, { businessId: capacityOwner.businessId, revision: preview.revision });
  await capacityOwner.client.mutation(api.sites.saveHostname, { businessId: capacityOwner.businessId, hostname: capacityOwner.hostname });
  await capacityOwner.client.mutation(api.sites.saveDraft, { businessId: capacityOwner.businessId, title: 'Capacity salon', description: 'Appointments', contact: 'Call 9876543210' });
  await capacityOwner.client.mutation(api.sites.publish, { businessId: capacityOwner.businessId });
  await configure(capacityOwner, { model: 'capacity' }); const capacityService = await serviceFor(capacityOwner, 'Capacity commitment');
  const capacityAccess = await visitor.action(api.appointmentLinks.book, { ...input, businessId: capacityOwner.businessId, hostname: capacityOwner.hostname, serviceId: capacityService });
  await expect(configure(capacityOwner).then(() => true)).rejects.toThrow(/Scheduling model cannot change/);
  expect(await visitor.query(api.appointments.privateView, { businessId: capacityOwner.businessId, ...capacityAccess })).toMatchObject({ schedulingModel: 'capacity', status: 'confirmed' });
});

test('staff operations authorize the active owner and independently reject foreign staff/service/business references without granting dashboard rights', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const a = await prepare(page, 'staff-scope-a.localhost'); await configure(a);
  const bContext = await browser.newContext(); const outsiderContext = await browser.newContext();
  try {
    const b = await prepare(await bContext.newPage(), 'staff-scope-b.localhost', 'b'); await configure(b);
    const serviceA = await serviceFor(a, 'A service'); const serviceB = await serviceFor(b, 'B service');
    const aStaff = await staffFor(a, 'A staff', [serviceA]); const bStaff = await staffFor(b, 'B staff', [serviceB]);
    const outsiderPage = await outsiderContext.newPage(); const outsiderIdentity = await signIn(outsiderPage, 'outsider'); const outsider = await directClient(outsiderPage);
    const namedStaff = await staffFor(a, outsiderIdentity.email, [serviceA]);
    await outsiderPage.goto(`/dashboard/${a.businessId}`);
    await visible(outsiderPage.getByRole('heading', { name: 'Workspace unavailable', exact: true }));
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const aContext = { businessId: a.businessId, hostname: a.hostname };
    const input = { ...aContext, serviceId: serviceA, startsAt: instant('10:00'), visitorName: 'Scoped staff visitor', phone: '9876543210' };
    const staffInput = { name: 'Forbidden edit', active: true, serviceIds: [serviceA], hours: hours() };
    async function denied(client: ConvexHttpClient) {
      await expect(client.query(api.appointmentStaff.ownerList, { businessId: a.businessId, paginationOpts }).then(() => true)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointmentStaff.save, { businessId: a.businessId, ...staffInput }).then(() => true)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointmentStaff.save, { businessId: a.businessId, staffId: aStaff, ...staffInput }).then(() => true)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointmentStaff.remove, { businessId: a.businessId, staffId: aStaff }).then(() => true)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.appointments.ownerList, { businessId: a.businessId, paginationOpts }).then(() => true)).rejects.toThrow(/Sign in again|unavailable to your account/);
    }
    await denied(anonymous); await denied(outsider); await denied(b.client);
    await expect(a.client.mutation(api.appointmentStaff.save, { businessId: a.businessId, staffId: bStaff, ...staffInput }).then(() => true)).rejects.toThrow(/Staff unavailable in this business/);
    await expect(a.client.mutation(api.appointmentStaff.remove, { businessId: a.businessId, staffId: bStaff }).then(() => true)).rejects.toThrow(/Staff unavailable in this business/);
    await expect(a.client.mutation(api.appointmentStaff.save, { businessId: a.businessId, staffId: aStaff, ...staffInput, serviceIds: [serviceB] }).then(() => true)).rejects.toThrow(/Service unavailable in this business/);
    await expect(a.client.mutation(api.appointmentStaff.save, { businessId: a.businessId, ...staffInput, serviceIds: [serviceB] }).then(() => true)).rejects.toThrow(/Service unavailable in this business/);
    const draft = await a.client.mutation(api.appointments.saveService, { businessId: a.businessId, details: { name: 'Draft only', description: '', pricePaise: 0, durationMinutes: 30, afterBufferMinutes: 0 } });
    await staffFor(a, 'Draft specialist', [draft]);
    expect(await anonymous.query(api.appointments.staffOptions, { ...aContext, serviceId: draft })).toBeNull();
    expect(await anonymous.query(api.appointments.staffOptions, { ...aContext, serviceId: serviceB })).toBeNull();
    expect(await anonymous.query(api.appointments.staffOptions, { ...aContext, hostname: b.hostname, serviceId: serviceA })).toBeNull();
    expect(await anonymous.query(api.appointments.staffOptions, { ...aContext, serviceId: serviceA })).toEqual({ model: 'staff', staff: [{ staffId: aStaff, name: 'A staff' }, { staffId: namedStaff, name: outsiderIdentity.email }] });
    const availability = { ...aContext, serviceId: serviceA, date: '2030-01-07', currentMinute: now.getTime() };
    expect(await anonymous.query(api.appointments.availability, { ...availability, staffId: bStaff })).toEqual([]);
    await expect(anonymous.action(api.appointmentLinks.book, { ...input, staffId: bStaff }).then(() => true)).rejects.toThrow(/Staff unavailable in this business/);
    await expect(anonymous.action(api.appointmentLinks.book, { ...input, staffId: aStaff, serviceId: serviceB }).then(() => true)).rejects.toThrow(/not available for online booking/);
    await expect(anonymous.action(api.appointmentLinks.book, { ...input, staffId: aStaff, hostname: b.hostname }).then(() => true)).rejects.toThrow(/not available for online booking/);
    const ineligible = await staffFor(a, 'Ineligible for A', []);
    expect(await anonymous.query(api.appointments.availability, { ...availability, staffId: ineligible })).toEqual([]);
    await expect(anonymous.action(api.appointmentLinks.book, { ...input, staffId: ineligible }).then(() => true)).rejects.toThrow(/hours, notice or horizon/);
    const access = await anonymous.action(api.appointmentLinks.book, { ...input, staffId: aStaff });
    const bAccess = await anonymous.action(api.appointmentLinks.book, { ...input, businessId: b.businessId, hostname: b.hostname, serviceId: serviceB, staffId: bStaff });
    expect(await anonymous.query(api.appointments.privateView, { ...access, businessId: b.businessId })).toBeNull();
    expect(await anonymous.query(api.appointments.privateView, { ...access, businessId: a.businessId, appointmentId: bAccess.appointmentId })).toBeNull();
    await expect(a.client.mutation(api.appointments.revokeLink, { businessId: a.businessId, appointmentId: bAccess.appointmentId }).then(() => true)).rejects.toThrow(/Appointment unavailable in this business/);
    await ownerAccess(a.identity, false); await denied(a.client);
    expect(await anonymous.query(api.appointments.privateView, { businessId: a.businessId, ...access })).toMatchObject({ staffId: aStaff, staffName: 'A staff', status: 'confirmed' });
  } finally { await bContext.close(); await outsiderContext.close(); }
});
