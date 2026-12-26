import { test, expect } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

const fixtures: Awaited<ReturnType<typeof provisionCapabilityBusiness>>[] = [];
test.afterEach(async () => { for (const owner of fixtures.splice(0)) await ownerAccess(owner, false); });
const now = Date.parse('2030-01-07T03:30:00Z');
const instant = (date: string, time: string) => Date.parse(`${date}T${time}:00+05:30`);
async function prepare(page: import('@playwright/test').Page, hostname: string, role: 'a' | 'b' = 'a', publish = true) {
  const identity = await provisionCapabilityBusiness(await signIn(page, role)); fixtures.push(identity);
  const businessId = identity.businessId as Id<'businesses'>;
  await page.goto(`/dashboard/${businessId}`);
  await expect(page.getByRole('heading', { name: 'Capability review fixture', exact: true })).toBeVisible();
  const client = await directClient(page);
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: false, appointments: true, forms: false } });
  const preview = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: preview.revision });
  await client.mutation(api.sites.saveHostname, { businessId, hostname });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Availability salon', description: 'Book a service', contact: 'Call the salon' });
  if (publish) await client.mutation(api.sites.publish, { businessId });
  await client.mutation(api.appointments.saveSettings, { businessId, timeZone: 'Asia/Kolkata', capacity: 1, durationMinutes: 30,
    afterBufferMinutes: 10, startSpacingMinutes: 10, minimumNoticeMinutes: 60, horizonDays: 14,
    hours: Array.from({ length: 7 }, (_, i) => ({ closed: i === 0, open: 540, close: 1020 })) });
  const serviceId = await client.mutation(api.appointments.saveService, { businessId, details: { name: 'Availability cut', description: 'Published details', pricePaise: 45000, durationMinutes: null, afterBufferMinutes: null } });
  await client.mutation(api.appointments.publishService, { businessId, serviceId, publish: true });
  return { businessId, client, serviceId, identity, context: { businessId, hostname } };
}

test('owner weekly breaks and time off react in open storefronts and preserve existing commitments', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'availability-blocks.localhost');
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  await anonymous.action(api.appointmentLinks.book, { ...owner.context, serviceId: owner.serviceId, startsAt: instant('2030-01-07', '12:00'), visitorName: 'Preserved commitment', phone: '9876543210' });
  const context = await browser.newContext({ timezoneId: 'America/New_York', viewport: { width: 390, height: 844 } });
  try {
    const visitor = await context.newPage(); await visitor.clock.setFixedTime(now);
    await visitor.goto('http://availability-blocks.localhost:3000');
    await visitor.getByRole('button', { name: 'Choose Availability cut' }).click();
    await visitor.getByLabel('Appointment date').fill('2030-01-07');
    await expect(visitor.getByRole('button', { name: '11:00', exact: true })).toBeVisible();
    const editor = page.getByRole('region', { name: 'Breaks and time off', exact: true });
    await expect(editor).toBeVisible();
    await editor.getByLabel('Break day').selectOption('1');
    await editor.getByLabel('Break starts').fill('11:30');
    await editor.getByLabel('Break ends').fill('12:30');
    await editor.getByRole('button', { name: 'Add weekly break', exact: true }).click();
    await expect(editor.getByText('Weekly break added.', { exact: true })).toBeVisible();
    await expect(visitor.getByRole('button', { name: '10:50', exact: true })).toBeVisible();
    await expect(visitor.getByRole('button', { name: '11:00', exact: true })).toHaveCount(0); // buffer crosses the break
    await expect(anonymous.action(api.appointmentLinks.book, { ...owner.context, serviceId: owner.serviceId,
      startsAt: instant('2030-01-07', '11:00'), visitorName: 'Stale break choice', phone: '9876543210' }).then(() => undefined)).rejects.toThrow(/no longer available/);
    await expect(visitor.getByRole('button', { name: '12:40', exact: true })).toBeVisible(); // original buffer still protects 12:30
    await editor.getByLabel('Time off starts').fill('2030-01-07T13:00');
    await editor.getByLabel('Time off ends').fill('2030-01-08T11:00');
    await editor.getByLabel('Time off note').fill('Private medical leave');
    await editor.getByRole('button', { name: 'Add time off', exact: true }).click();
    await expect(editor.getByText('Time off added.', { exact: true })).toBeVisible();
    await expect(visitor.getByRole('button', { name: '12:40', exact: true })).toHaveCount(0);
    await visitor.getByLabel('Appointment date').fill('2030-01-08');
    await expect(visitor.getByRole('button', { name: '10:50', exact: true })).toHaveCount(0);
    await expect(visitor.getByRole('button', { name: '11:00', exact: true })).toBeVisible();
    await expect(anonymous.action(api.appointmentLinks.book, { ...owner.context, serviceId: owner.serviceId,
      startsAt: instant('2030-01-08', '10:50'), visitorName: 'Stale time-off choice', phone: '9876543210' }).then(() => undefined)).rejects.toThrow(/no longer available/);
    await expect(visitor.getByText('Private medical leave')).toHaveCount(0);
    await page.reload();
    await expect(editor.getByText('Private medical leave', { exact: true })).toBeVisible();
    await expect(page.getByRole('article', { name: 'Appointment for Preserved commitment', exact: true })).toBeVisible();
    await editor.getByRole('button', { name: 'Remove time off', exact: true }).click();
    await expect(visitor.getByRole('button', { name: '10:00', exact: true })).toBeVisible();
    await visitor.getByLabel('Appointment date').fill('2030-01-14');
    await expect(visitor.getByRole('button', { name: '11:00', exact: true })).toHaveCount(0); // recurring Monday
    await editor.getByRole('button', { name: 'Remove weekly break', exact: true }).click();
    await expect(visitor.getByRole('button', { name: '11:00', exact: true })).toBeVisible();
  } finally { await context.close(); }
});

test('manual admission enforces server notice, horizon, hours, spacing, blocks and supplied contact validation without weakening website requirements', async ({ page }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'availability-rules.localhost');
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const manual = (localStartsAt: string, extra: { visitorName?: string; phone?: string; occurrence?: 'first' | 'second' } = {}) => owner.client.mutation(api.appointmentManual.book,
    { businessId: owner.businessId, serviceId: owner.serviceId, source: 'walk-in', localStartsAt, ...extra });
  const website = (date: string, time: string, visitorName = 'Web visitor', phone = '9876543210') => anonymous.action(api.appointmentLinks.book,
    { ...owner.context, serviceId: owner.serviceId, startsAt: instant(date, time), visitorName, phone }).then(() => undefined);
  for (const time of ['2030-01-07T09:50', '2030-01-07T10:01', '2030-01-07T16:30', '2030-01-13T10:00', '2030-01-21T09:10']) {
    await expect(manual(time)).rejects.toThrow(/hours, notice or horizon/);
  }
  await expect(manual('2030-01-07T15:00', { phone: 'invalid' })).rejects.toThrow(/phone number/);
  await expect(manual('2030-01-07T15:00', { visitorName: 'x'.repeat(121) })).rejects.toThrow(/name up to/);
  await expect(website('2030-01-07', '15:00', '', '9876543210')).rejects.toThrow(/name and a phone/);
  await expect(website('2030-01-07', '15:00', 'Web visitor', '')).rejects.toThrow(/name and a phone/);
  await owner.client.mutation(api.appointmentAvailability.addBreak, { businessId: owner.businessId, weekday: 1, open: 660, close: 720 });
  await expect(manual('2030-01-07T10:30')).rejects.toThrow(/no longer available/); // 10:30 + 40 minutes crosses 11:00
  await expect(website('2030-01-07', '10:30')).rejects.toThrow(/no longer available/);
  await owner.client.mutation(api.appointmentAvailability.addTimeOff, { businessId: owner.businessId,
    localStartsAt: '2030-01-08T13:00', localEndsAt: '2030-01-09T10:00', note: 'Private absence' });
  await expect(manual('2030-01-08T12:30')).rejects.toThrow(/no longer available/);
  await expect(manual('2030-01-09T09:50')).rejects.toThrow(/no longer available/);
  await expect(website('2030-01-08', '12:30')).rejects.toThrow(/no longer available/);
  await manual('2030-01-07T10:00'); // inclusive minimum notice
  await manual('2030-01-07T12:00'); // exact break end
  await manual('2030-01-07T16:20'); // buffer ends exactly at closing
  await manual('2030-01-09T10:00'); // exact time-off end
  await manual('2030-01-21T09:00'); // inclusive 14-day rolling horizon
  const rows = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page;
  expect(rows).toHaveLength(5);
  for (const row of rows) { expect(row.source).toBe('walk-in'); expect(row.visitorName).toBeUndefined(); expect(row.phone).toBeUndefined(); }
  const projection = await anonymous.query(api.appointments.availability, { ...owner.context, serviceId: owner.serviceId, date: '2030-01-07', currentMinute: now });
  expect(projection.every(value => typeof value === 'number')).toBe(true);
  expect(projection).toContain(instant('2030-01-07', '15:00')); // invalid visitor attempts reserved nothing
  const dstSettings = { businessId: owner.businessId, capacity: 1, durationMinutes: 30, afterBufferMinutes: 0,
    startSpacingMinutes: 30, minimumNoticeMinutes: 0, horizonDays: 90, hours: Array.from({ length: 7 }, () => ({ closed: false, open: 60, close: 240 })) };
  await owner.client.mutation(api.appointments.saveSettings, { ...dstSettings, timeZone: 'Australia/Sydney' });
  await manual('2030-04-07T02:00', { occurrence: 'first' });
  await manual('2030-04-07T02:00', { occurrence: 'second' });
  const repeated = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page;
  expect(repeated.filter(row => row.timeZone === 'Australia/Sydney').map(row => row.startsAt).sort()).toEqual([
    Date.parse('2030-04-06T15:00:00Z'), Date.parse('2030-04-06T16:00:00Z'),
  ]);
  await owner.client.mutation(api.appointments.saveSettings, { ...dstSettings, timeZone: 'America/New_York' });
  await expect(manual('2030-03-10T02:00')).rejects.toThrow(/does not exist/);
  await expect(owner.client.mutation(api.appointmentAvailability.addTimeOff, { businessId: owner.businessId,
    localStartsAt: '2030-03-10T02:00', localEndsAt: '2030-03-10T04:00', note: '' })).rejects.toThrow(/does not exist/);
});

test('private availability and manual entry independently enforce active ownership, business references and immutable source boundaries', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const a = await prepare(page, 'availability-auth-a.localhost');
  const contextB = await browser.newContext();
  try {
    const pageB = await contextB.newPage();
    const b = await prepare(pageB, 'availability-auth-b.localhost', 'b', false);
    a.client = await directClient(page); b.client = await directClient(pageB);
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const blockA = await a.client.mutation(api.appointmentAvailability.addBreak, { businessId: a.businessId, weekday: 1, open: 660, close: 720 });
    const blockB = await b.client.mutation(api.appointmentAvailability.addTimeOff, { businessId: b.businessId,
      localStartsAt: '2030-01-08T13:00', localEndsAt: '2030-01-08T14:00', note: 'B private time off' });
    async function denied(client: ConvexHttpClient, businessId: Id<'businesses'>, serviceId: Id<'appointmentServices'>, blockId: Id<'appointmentAvailability'>) {
      await expect(client.query(api.appointmentAvailability.ownerList, { businessId })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointmentAvailability.addBreak, { businessId, weekday: 1, open: 660, close: 720 })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointmentAvailability.addTimeOff, { businessId, localStartsAt: '2030-01-08T13:00', localEndsAt: '2030-01-08T14:00', note: '' })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointmentAvailability.remove, { businessId, blockId })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointmentManual.book, { businessId, serviceId, source: 'phone', localStartsAt: '2030-01-07T10:00' })).rejects.toThrow(/Sign in again|unavailable to your account/);
    }
    await denied(a.client, b.businessId, b.serviceId, blockB);
    await denied(b.client, a.businessId, a.serviceId, blockA);
    await denied(anonymous, a.businessId, a.serviceId, blockA);
    await expect(a.client.mutation(api.appointmentAvailability.remove, { businessId: a.businessId, blockId: blockB })).rejects.toThrow(/unavailable in this business/);
    await expect(a.client.mutation(api.appointmentManual.book, { businessId: a.businessId, serviceId: b.serviceId, source: 'phone', localStartsAt: '2030-01-07T10:00' })).rejects.toThrow(/Service unavailable in this business/);
    const hours = Array.from({ length: 7 }, (_, i) => ({ closed: i === 0, open: 540, close: 1020 }));
    const bStaff = await b.client.mutation(api.appointmentStaff.save, { businessId: b.businessId, name: 'B private staff', active: true, hours, serviceIds: [b.serviceId] });
    const aStaff = await a.client.mutation(api.appointmentStaff.save, { businessId: a.businessId, name: 'A capacity staff record', active: true, hours, serviceIds: [a.serviceId] });
    await expect(a.client.mutation(api.appointmentManual.book, { businessId: a.businessId, serviceId: a.serviceId, staffId: bStaff, source: 'phone', localStartsAt: '2030-01-07T10:00' })).rejects.toThrow(/Staff unavailable in this business/);
    await expect(a.client.mutation(api.appointmentManual.book, { businessId: a.businessId, serviceId: a.serviceId, staffId: aStaff, source: 'phone', localStartsAt: '2030-01-07T10:00' })).rejects.toThrow(/capacity scheduling/);
    await expect(a.client.mutation(api.appointmentManual.book, { businessId: a.businessId, serviceId: a.serviceId, source: 'website' as 'phone', localStartsAt: '2030-01-07T10:00' })).rejects.toThrow(/source/);
    await expect(anonymous.action(api.appointmentLinks.book, { ...a.context, serviceId: a.serviceId,
      startsAt: instant('2030-01-07', '10:00'), visitorName: 'Source override', phone: '9876543210', ...{ source: 'walk-in' } }).then(() => undefined)).rejects.toThrow(/source/);
    expect((await anonymous.query(api.appointments.catalog, { ...a.context, businessId: b.businessId, paginationOpts: { numItems: 20, cursor: null } })).page).toEqual([]);
    expect(await anonymous.query(api.appointments.availability, { ...a.context, serviceId: b.serviceId, date: '2030-01-07', currentMinute: now })).toEqual([]);
    const catalog = (await anonymous.query(api.appointments.catalog, { ...a.context, paginationOpts: { numItems: 20, cursor: null } })).page;
    expect(catalog).toEqual([{ serviceId: a.serviceId, name: 'Availability cut', description: 'Published details', pricePaise: 45000, durationMinutes: 30, timeZone: 'Asia/Kolkata' }]);
    await b.client.mutation(api.appointments.saveSettings, { businessId: b.businessId, model: 'staff', timeZone: 'Asia/Kolkata',
      capacity: 1, durationMinutes: 30, afterBufferMinutes: 10, startSpacingMinutes: 10, minimumNoticeMinutes: 60, horizonDays: 14, hours });
    const manualB = pageB.getByRole('region', { name: 'Manual appointment', exact: true });
    await manualB.getByLabel('Manual service').selectOption(b.serviceId);
    await manualB.getByLabel('Manual staff', { exact: true }).selectOption(bStaff);
    await manualB.getByLabel('Manual appointment starts').fill('2030-01-07T10:00');
    await manualB.getByRole('button', { name: 'Confirm manual appointment', exact: true }).click();
    await expect(manualB.getByText('Manual appointment confirmed.', { exact: true })).toBeVisible();
    expect((await anonymous.query(api.appointments.catalog, { ...b.context, paginationOpts: { numItems: 20, cursor: null } })).page).toEqual([]);
    await ownerAccess(a.identity, false);
    await denied(a.client, a.businessId, a.serviceId, blockA);
    expect((await b.client.query(api.appointmentAvailability.ownerList, { businessId: b.businessId })).blocks[0]).toMatchObject({ note: 'B private time off' });
  } finally { await contextB.close(); }
});

test('owner walk-ins may omit details, phone and website origins persist, and manual and online admission contend atomically', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'availability-manual.localhost');
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = await browser.newContext();
  try {
    const visitor = await context.newPage(); await visitor.clock.setFixedTime(now);
    await visitor.goto('http://availability-manual.localhost:3000');
    await visitor.getByRole('button', { name: 'Choose Availability cut' }).click();
    await visitor.getByLabel('Appointment date').fill('2030-01-07');
    await expect(visitor.getByRole('button', { name: '10:00', exact: true })).toBeVisible();
    const manual = page.getByRole('region', { name: 'Manual appointment', exact: true });
    await expect(manual).toBeVisible();
    await manual.getByLabel('Manual service').selectOption(owner.serviceId);
    await manual.getByLabel('Appointment source').selectOption('walk-in');
    await manual.getByLabel('Manual appointment starts').fill('2030-01-07T10:00');
    await manual.getByRole('button', { name: 'Confirm manual appointment', exact: true }).click();
    await expect(manual.getByText('Manual appointment confirmed.', { exact: true })).toBeVisible();
    await expect(visitor.getByRole('button', { name: '10:00', exact: true })).toHaveCount(0);
    await expect(visitor.getByRole('button', { name: '10:30', exact: true })).toHaveCount(0);
    await expect(visitor.getByRole('button', { name: '10:40', exact: true })).toBeVisible();
    const records = page.getByRole('region', { name: 'Confirmed appointments', exact: true });
    await expect(records.getByText(/Source: walk-in/)).toBeVisible();
    await expect(records.getByText('Not provided', { exact: true })).toHaveCount(2);
    await manual.getByLabel('Appointment source').selectOption('phone');
    await manual.getByLabel('Manual appointment starts').fill('2030-01-07T14:00');
    await manual.getByLabel('Visitor name (optional)').fill('Phone visitor');
    await manual.getByLabel('Visitor phone (optional)').fill('+91 98765 43210');
    await manual.getByRole('button', { name: 'Confirm manual appointment', exact: true }).click();
    await expect(records.getByRole('article', { name: 'Appointment for Phone visitor', exact: true }).getByText(/Source: phone/)).toBeVisible();
    await visitor.getByRole('button', { name: '11:00', exact: true }).click();
    await expect(visitor.getByLabel('Your name')).toHaveAttribute('required', '');
    await expect(visitor.getByLabel('Phone number')).toHaveAttribute('required', '');
    await visitor.getByLabel('Your name').fill('Website visitor');
    await visitor.getByLabel('Phone number').fill('9876543210');
    await visitor.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
    await expect(visitor.getByRole('heading', { name: 'Appointment confirmed', exact: true })).toBeVisible();
    await expect(records.getByRole('article', { name: 'Appointment for Website visitor', exact: true }).getByText(/Source: website/)).toBeVisible();
    const race = await Promise.allSettled([
      owner.client.mutation(api.appointmentManual.book, { businessId: owner.businessId, serviceId: owner.serviceId, source: 'phone', localStartsAt: '2030-01-07T12:00' }),
      anonymous.action(api.appointmentLinks.book, { ...owner.context, serviceId: owner.serviceId, startsAt: instant('2030-01-07', '12:00'), visitorName: 'Race website visitor', phone: '9876543210' }).then(() => undefined),
    ]);
    expect(race.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(race.filter(r => r.status === 'rejected')).toHaveLength(1);
    const loser = race.find(r => r.status === 'rejected');
    if (loser?.status === 'rejected') expect(String(loser.reason)).toMatch(/no longer available/);
    const rows = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page;
    expect(rows).toHaveLength(4);
    expect(rows.find(row => row.startsAt === instant('2030-01-07', '10:00'))).toMatchObject({ source: 'walk-in', durationMinutes: 30, afterBufferMinutes: 10, pricePaise: 45000 });
    expect(rows.find(row => row.visitorName === 'Phone visitor')).toMatchObject({ source: 'phone', phone: '+919876543210' });
    expect(rows.find(row => row.visitorName === 'Website visitor')).toMatchObject({ source: 'website' });
    expect(rows.find(row => row.startsAt === instant('2030-01-07', '12:00'))?.source).toBe(race[0].status === 'fulfilled' ? 'phone' : 'website');
    await page.reload();
    await expect(records.getByText(/Source: walk-in/)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await context.close(); }
});

test('staff manual entry shares eligibility, business blocks, protected calendars and atomic last-person admission with the website', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'availability-staff.localhost');
  const hours = Array.from({ length: 7 }, (_, i) => ({ closed: i === 0, open: 540, close: 1020 }));
  await owner.client.mutation(api.appointments.saveSettings, { businessId: owner.businessId, model: 'staff', timeZone: 'Asia/Kolkata',
    capacity: 1, durationMinutes: 30, afterBufferMinutes: 10, startSpacingMinutes: 10, minimumNoticeMinutes: 60, horizonDays: 14, hours });
  const person = (name: string, serviceIds = [owner.serviceId], staffHours = hours, active = true) => owner.client.mutation(api.appointmentStaff.save,
    { businessId: owner.businessId, name, serviceIds, hours: staffHours, active });
  const staffA = await person('Manual staff A');
  const staffB = await person('Manual staff B');
  const ineligible = await person('Not eligible', []);
  const late = await person('Afternoon only', [owner.serviceId], hours.map(h => ({ ...h, open: 780 })));
  const inactive = await person('Inactive person', [owner.serviceId], hours, false);
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = await browser.newContext();
  try {
    const visitor = await context.newPage(); await visitor.clock.setFixedTime(now);
    await visitor.goto('http://availability-staff.localhost:3000');
    await visitor.getByRole('button', { name: 'Choose Availability cut' }).click();
    await visitor.getByLabel('Choose staff', { exact: true }).selectOption(staffA);
    await visitor.getByLabel('Appointment date').fill('2030-01-07');
    await expect(visitor.getByRole('button', { name: '10:00', exact: true })).toBeVisible();
    const manual = page.getByRole('region', { name: 'Manual appointment', exact: true });
    await manual.getByLabel('Manual service').selectOption(owner.serviceId);
    await expect(manual.getByLabel('Manual staff', { exact: true })).toBeVisible();
    await manual.getByLabel('Manual staff', { exact: true }).selectOption(staffA);
    await manual.getByLabel('Manual appointment starts').fill('2030-01-07T10:00');
    await manual.getByRole('button', { name: 'Confirm manual appointment', exact: true }).click();
    await expect(manual.getByText('Manual appointment confirmed.', { exact: true })).toBeVisible();
    await expect(visitor.getByRole('button', { name: '10:30', exact: true })).toHaveCount(0);
    await expect(visitor.getByRole('button', { name: '10:40', exact: true })).toBeVisible();
    await visitor.getByLabel('Choose staff', { exact: true }).selectOption(staffB);
    await expect(visitor.getByRole('button', { name: '10:00', exact: true })).toBeVisible();
    const book = (staffId: Id<'appointmentStaff'>, localStartsAt: string, source: 'phone' | 'walk-in' = 'walk-in') => owner.client.mutation(api.appointmentManual.book,
      { businessId: owner.businessId, serviceId: owner.serviceId, staffId, localStartsAt, source });
    await book(staffB, '2030-01-07T10:00'); // Two independent people, unused capacity setting is one.
    await expect(book(ineligible, '2030-01-07T12:00')).rejects.toThrow(/hours, notice or horizon/);
    await expect(book(inactive, '2030-01-07T12:00')).rejects.toThrow(/hours, notice or horizon/);
    await expect(book(late, '2030-01-07T12:00')).rejects.toThrow(/hours, notice or horizon/);
    await owner.client.mutation(api.appointmentAvailability.addBreak, { businessId: owner.businessId, weekday: 1, open: 660, close: 720 });
    for (const staffId of [staffA, staffB]) {
      await expect(book(staffId, '2030-01-07T10:30')).rejects.toThrow(/no longer available/);
      const slots = await anonymous.query(api.appointments.availability, { ...owner.context, serviceId: owner.serviceId, staffId, date: '2030-01-07', currentMinute: now });
      expect(slots).not.toContain(instant('2030-01-07', '10:30'));
      expect(slots).toContain(instant('2030-01-07', '12:00'));
    }
    const anySlots = await anonymous.query(api.appointments.availability, { ...owner.context, serviceId: owner.serviceId, date: '2030-01-07', currentMinute: now });
    expect(anySlots).not.toContain(instant('2030-01-07', '11:00'));
    await expect(anonymous.action(api.appointmentLinks.book, { ...owner.context, serviceId: owner.serviceId,
      startsAt: instant('2030-01-07', '11:00'), visitorName: 'Blocked any person', phone: '9876543210' }).then(() => undefined)).rejects.toThrow(/no longer available/);
    await book(staffA, '2030-01-07T12:00'); // Exact break end.
    await owner.client.mutation(api.appointmentAvailability.addTimeOff, { businessId: owner.businessId, localStartsAt: '2030-01-08T13:00', localEndsAt: '2030-01-08T14:30', note: 'Staff-private closure' });
    await expect(book(staffA, '2030-01-08T12:30')).rejects.toThrow(/no longer available/);
    await expect(anonymous.action(api.appointmentLinks.book, { ...owner.context, serviceId: owner.serviceId,
      startsAt: instant('2030-01-08', '13:00'), visitorName: 'Blocked any person', phone: '9876543210' }).then(() => undefined)).rejects.toThrow(/no longer available/);
    await book(staffA, '2030-01-08T14:30');
    await owner.client.mutation(api.appointmentStaff.remove, { businessId: owner.businessId, staffId: staffB });
    await owner.client.mutation(api.appointmentStaff.remove, { businessId: owner.businessId, staffId: late });
    const race = await Promise.allSettled([
      book(staffA, '2030-01-07T14:00', 'phone'),
      anonymous.action(api.appointmentLinks.book, { ...owner.context, serviceId: owner.serviceId,
        startsAt: instant('2030-01-07', '14:10'), visitorName: 'Last-person website', phone: '9876543210' }).then(() => undefined),
    ]);
    expect(race.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(race.filter(r => r.status === 'rejected')).toHaveLength(1);
    const loser = race.find(r => r.status === 'rejected'); if (loser?.status === 'rejected') expect(String(loser.reason)).toMatch(/no longer available/);
    await owner.client.mutation(api.appointmentAvailability.addBreak, { businessId: owner.businessId, weekday: 1, open: 570, close: 630 }); // Existing 10:00 commitments survive a new block.
    await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, staffId: staffA, name: 'Renamed staff A', active: true, hours, serviceIds: [owner.serviceId] });
    const rows = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page;
    expect(rows.filter(row => row.startsAt === instant('2030-01-07', '10:00'))).toHaveLength(2);
    expect(rows.find(row => row.startsAt === instant('2030-01-07', '10:00') && row.staffId === staffA)).toMatchObject({ source: 'phone', staffName: 'Manual staff A', schedulingModel: 'staff', durationMinutes: 30, afterBufferMinutes: 10 });
    expect(rows.find(row => row.startsAt === instant('2030-01-07', '10:00') && row.staffId === staffB)).toMatchObject({ source: 'walk-in', staffName: 'Manual staff B' });
    await expect(owner.client.mutation(api.appointments.saveSettings, { businessId: owner.businessId, model: 'capacity', timeZone: 'Asia/Kolkata',
      capacity: 1, durationMinutes: 30, afterBufferMinutes: 10, startSpacingMinutes: 10, minimumNoticeMinutes: 60, horizonDays: 14, hours })).rejects.toThrow(/model cannot change/);
  } finally { await context.close(); }
});
