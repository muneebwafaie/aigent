import { count, value, visible, privateHref } from './private-assertions';
import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

const fixtures: Awaited<ReturnType<typeof provisionCapabilityBusiness>>[] = [];
test.afterEach(async () => {
  for (const owner of fixtures.splice(0)) await ownerAccess(owner, false);
});

const now = new Date('2030-01-07T03:30:00Z'); // Monday 09:00 Asia/Kolkata.
// Navigation failures must not copy bearer fragments into Playwright error artifacts.
async function openPrivate(page: Page, url: string) {
  try { return await page.goto(url); }
  catch { throw new Error('Could not open the private appointment view.'); }
}
async function reloadPrivate(page: Page) {
  try { return await page.reload(); }
  catch { throw new Error('Could not reload the private appointment view.'); }
}
async function prepare(page: Page, hostname: string, options: { role?: 'a' | 'b'; publish?: boolean } = {}) {
  const owner = await provisionCapabilityBusiness(await signIn(page, options.role ?? 'a'));
  fixtures.push(owner);
  const businessId = owner.businessId as Id<'businesses'>;
  await page.goto(`/dashboard/${businessId}`);
  await visible(page.getByRole('heading', { name: 'Capability review fixture', exact: true }));
  const client = await directClient(page);
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: false, appointments: true, forms: false } });
  const preview = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: preview.revision });
  await client.mutation(api.sites.saveHostname, { businessId, hostname });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Shared capacity salon', description: 'Book one service', contact: 'Call 9876543210' });
  if (options.publish !== false) await client.mutation(api.sites.publish, { businessId });
  return { businessId, client, identity: owner };
}

test('owner sets capacity and a published service; a phone-only visitor receives a persisted private confirmation', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { businessId } = await prepare(page, 'appointment-first.localhost');
  const settings = page.getByRole('region', { name: 'Appointment settings', exact: true });
  await visible(settings);
  await settings.getByLabel('Shared concurrent capacity').fill('2');
  await settings.getByLabel('Default duration (minutes)').fill('30');
  await settings.getByLabel('Default after-buffer (minutes)').fill('10');
  await settings.getByRole('button', { name: 'Save appointment settings' }).click();
  await visible(settings.getByText('Appointment settings saved.', { exact: true }));
  const service = page.getByRole('region', { name: 'New service', exact: true });
  await service.getByLabel('Service name').fill('Cut and wash');
  await service.getByLabel('Price (INR)').fill('450');
  await service.getByRole('button', { name: 'Save service draft' }).click();
  const saved = page.getByRole('region', { name: 'Service: Cut and wash', exact: true });
  await saved.getByRole('button', { name: 'Publish service', exact: true }).click();
  await visible(saved.getByText('Published', { exact: true }));
  await page.reload();
  await value(settings.getByLabel('Shared concurrent capacity'), '2');
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await context.newPage();
    await visitor.clock.setFixedTime(now);
    await visitor.goto('http://appointment-first.localhost:3000');
    await visitor.getByRole('button', { name: 'Choose Cut and wash' }).click();
    await visible(visitor.getByText('30 minutes · ₹450.00', { exact: true }));
    await visitor.getByLabel('Appointment date').fill('2030-01-07');
    await visitor.getByRole('button', { name: '10:00', exact: true }).click();
    await visitor.getByLabel('Your name').fill('Priya');
    await visitor.getByLabel('Phone number').fill('9876543210');
    await count(visitor.getByLabel('Email'), 0);
    await visitor.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
    await visible(visitor.getByRole('heading', { name: 'Appointment confirmed', exact: true }));
    const link = visitor.getByRole('link', { name: 'Save your private appointment link' });
    const href = await privateHref(link);
    expect(Boolean(href?.includes('/appointment#'))).toBe(true);
    await openPrivate(visitor, new URL(href!, visitor.url()).href);
    await visible(visitor.getByText('Cut and wash', { exact: true }));
    await visible(visitor.getByText('Priya', { exact: true }));
    await reloadPrivate(visitor);
    await visible(visitor.getByText('30 minutes · ₹450.00', { exact: true }));
    await visible(visitor.getByText('9876543210', { exact: true }));
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goto(`/dashboard/${businessId}`);
    await visible(page.getByRole('region', { name: 'Confirmed appointments' }).getByText('Priya', { exact: true }));
  } finally { await context.close(); }
});

async function configured(owner: Awaited<ReturnType<typeof prepare>>, overrides: Partial<Parameters<typeof owner.client.mutation<typeof api.appointments.saveSettings>>[1]> = {}) {
  await owner.client.mutation(api.appointments.saveSettings, { businessId: owner.businessId, timeZone: 'Asia/Kolkata', capacity: 2, durationMinutes: 30,
    afterBufferMinutes: 10, startSpacingMinutes: 10, minimumNoticeMinutes: 60, horizonDays: 7,
    hours: Array.from({ length: 7 }, (_, i) => ({ closed: i === 0, open: 540, close: 1020 })), ...overrides });
}
async function publishedService(owner: Awaited<ReturnType<typeof prepare>>, name: string, durationMinutes: number | null, afterBufferMinutes: number | null, pricePaise = 45000) {
  const serviceId = await owner.client.mutation(api.appointments.saveService, { businessId: owner.businessId,
    details: { name, description: `${name} details`, durationMinutes, afterBufferMinutes, pricePaise } });
  await owner.client.mutation(api.appointments.publishService, { businessId: owner.businessId, serviceId, publish: true });
  return serviceId;
}
const instant = (date: string, time: string) => Date.parse(`${date}T${time}:00+05:30`);

// The public API calls below are the same admission/read boundaries used by the rendered app.
// They permit deterministic contention without testing database tables or internal helpers.
test('mixed services consume one shared pool throughout service and buffer, with atomic last-capacity contention and half-open ends', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'appointment-capacity.localhost');
  await configured(owner);
  const long = await publishedService(owner, 'Long combined service', 60, 10);
  const short = await publishedService(owner, 'Short service', 30, 10);
  const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const another = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = { businessId: owner.businessId, hostname: 'appointment-capacity.localhost' };
  const book = (client: typeof visitor, serviceId: Id<'appointmentServices'>, date: string, time: string, visitorName: string) =>
    client.action(api.appointmentLinks.book, { ...context, serviceId, startsAt: instant(date, time), visitorName, phone: '9876543210' });
  await book(visitor, long, '2030-01-07', '10:00', 'Long commitment');
  await book(visitor, short, '2030-01-07', '10:40', 'Later short commitment');
  await expect(book(visitor, long, '2030-01-07', '10:10', 'Would overfill later').then(() => true)).rejects.toThrow(/no longer available/);

  const browserContext = await browser.newContext({ timezoneId: 'UTC' });
  try {
    const storefront = await browserContext.newPage();
    await storefront.clock.setFixedTime(now);
    await storefront.goto('http://appointment-capacity.localhost:3000');
    await storefront.getByRole('button', { name: 'Choose Long combined service' }).click();
    await storefront.getByLabel('Appointment date').fill('2030-01-07');
    await visible(storefront.getByRole('button', { name: '11:20', exact: true }));
    await count(storefront.getByRole('button', { name: '10:10', exact: true }), 0);
    await visible(storefront.getByText('All dates and times use Asia/Kolkata.', { exact: true }));
  } finally { await browserContext.close(); }

  await book(visitor, long, '2030-01-08', '10:00', 'One unit already occupied');
  const race = await Promise.allSettled([
    book(visitor, short, '2030-01-08', '10:10', 'Race visitor one'),
    book(another, short, '2030-01-08', '10:30', 'Race visitor two'),
  ]);
  expect(race.filter(result => result.status === 'fulfilled').length).toBe(1);
  expect(race.filter(result => result.status === 'rejected').length).toBe(1);
  const loser = race.find(result => result.status === 'rejected');
  if (loser?.status === 'rejected') expect(String(loser.reason)).toMatch(/no longer available/);
  const committed = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page;
  expect(committed.filter(booking => booking.startsAt >= instant('2030-01-08', '00:00') && booking.startsAt < instant('2030-01-09', '00:00'))).toHaveLength(2);
  const winner = race.find(result => result.status === 'fulfilled');
  if (winner?.status !== 'fulfilled') throw new Error('Expected one confirmed visitor.');
  const persisted = await another.query(api.appointments.privateView, { businessId: owner.businessId, ...winner.value });
  expect(persisted).toMatchObject({ serviceName: 'Short service', durationMinutes: 30, status: 'confirmed' });

  await configured(owner, { capacity: 1 });
  await book(visitor, short, '2030-01-09', '10:00', 'Buffered booking');
  await expect(book(visitor, short, '2030-01-09', '10:30', 'Inside protected buffer').then(() => true)).rejects.toThrow(/no longer available/);
  await book(visitor, short, '2030-01-09', '10:40', 'Exactly at protected end');

  await configured(owner, { capacity: 2 });
  await book(visitor, short, '2030-01-10', '10:00', 'Adjacent first');
  await book(visitor, short, '2030-01-10', '10:40', 'Adjacent second');
  await book(visitor, long, '2030-01-10', '10:10', 'Spans both with capacity');
  await page.reload();
  const records = page.getByRole('region', { name: 'Confirmed appointments', exact: true });
  await visible(records.getByText('Exactly at protected end', { exact: true }));
  await visible(records.getByText('Spans both with capacity', { exact: true }));
  await count(records.getByText('Would overfill later', { exact: true }), 0);
});

test('booked snapshots and protected time survive settings and publication changes; private links are scoped, revocable and manually reissued', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { identities } = await import('./support');
  const owner = await prepare(page, 'appointment-snapshots.localhost');
  await configured(owner, { capacity: 1 });
  const serviceId = await publishedService(owner, 'Original service', null, null);
  const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = { businessId: owner.businessId, hostname: 'appointment-snapshots.localhost' };
  const access = await visitor.action(api.appointmentLinks.book, { ...context, serviceId, startsAt: instant('2030-01-07', '10:00'), visitorName: 'Snapshot visitor', phone: '+91 98765 43210' });
  const other = await visitor.action(api.appointmentLinks.book, { ...context, serviceId, startsAt: instant('2030-01-07', '12:00'), visitorName: 'Other visitor', phone: '9876543210' });
  const privateArgs = { businessId: owner.businessId, ...access };
  expect(await visitor.query(api.appointments.privateView, { ...privateArgs, token: '' })).toBeNull();
  expect(await visitor.query(api.appointments.privateView, { ...privateArgs, token: '0'.repeat(64) })).toBeNull();
  expect(await visitor.query(api.appointments.privateView, { ...privateArgs, appointmentId: other.appointmentId })).toBeNull();
  expect(await visitor.query(api.appointments.privateView, { ...privateArgs, businessId: (await identities()).b.businessId })).toBeNull();
  expect(await visitor.query(api.appointments.privateView, { businessId: 'invalid', appointmentId: 'invalid', token: access.token })).toBeNull();

  const visitorContext = await browser.newContext({ timezoneId: 'UTC' });
  try {
    const privatePage = await visitorContext.newPage();
    const link = `http://localhost:3000/appointment#${new URLSearchParams(privateArgs)}`;
    const response = await openPrivate(privatePage, link);
    expect(response?.headers()['cache-control']).toContain('no-store');
    expect(response?.headers()['referrer-policy']).toBe('no-referrer');
    expect((await response!.text()).includes(access.token)).toBe(false);
    await visible(privatePage.getByText('Original service', { exact: true }));
    await visible(privatePage.getByText('+919876543210', { exact: true }));

    const editor = page.getByRole('region', { name: 'Service: Original service', exact: true });
    await editor.getByLabel('Service name').fill('Future premium service');
    await editor.getByLabel('Service description').fill('Future premium description');
    await editor.getByLabel('Price (INR)').fill('900');
    await editor.getByLabel('Duration override (minutes)').fill('60');
    await editor.getByLabel('After-buffer override (minutes)').fill('20');
    await editor.getByRole('button', { name: 'Save service draft', exact: true }).click();
    const changed = page.getByRole('region', { name: 'Service: Future premium service', exact: true });
    await visible(changed.getByText('Service draft saved. Publish it to update the website.', { exact: true }));
    const catalogArgs = { ...context, paginationOpts: { numItems: 20, cursor: null } };
    expect((await visitor.query(api.appointments.catalog, catalogArgs)).page).toEqual([
      { serviceId, name: 'Original service', description: 'Original service details', durationMinutes: 30, pricePaise: 45000, timeZone: 'Asia/Kolkata' },
    ]);
    await changed.getByRole('button', { name: 'Publish service', exact: true }).click();
    await visible(changed.getByText('Service published.', { exact: true }));
    expect((await visitor.query(api.appointments.catalog, catalogArgs)).page[0]).toMatchObject({ name: 'Future premium service', durationMinutes: 60, pricePaise: 90000 });
    await configured(owner, { capacity: 1, timeZone: 'America/New_York', durationMinutes: 45, afterBufferMinutes: 0,
      hours: Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 570 })) });
    await reloadPrivate(privatePage);
    await visible(privatePage.getByText('Original service', { exact: true }));
    await visible(privatePage.getByText('30 minutes · ₹450.00', { exact: true }));
    await visible(privatePage.getByText('Asia/Kolkata', { exact: true }));
    const persisted = await visitor.query(api.appointments.privateView, privateArgs);
    expect(persisted).toMatchObject({ businessName: 'Shared capacity salon', startsAt: Date.parse('2030-01-07T04:30:00Z'), serviceEndsAt: Date.parse('2030-01-07T05:00:00Z'), durationMinutes: 30, pricePaise: 45000, timeZone: 'Asia/Kolkata', serviceDescription: 'Original service details' });
    await configured(owner, { capacity: 1, durationMinutes: 10, afterBufferMinutes: 0 });
    const availabilityArgs = { ...context, serviceId, date: '2030-01-07', currentMinute: now.getTime() };
    const starts = await visitor.query(api.appointments.availability, availabilityArgs);
    expect(starts).not.toContain(instant('2030-01-07', '10:30'));
    expect(starts).toContain(instant('2030-01-07', '10:40'));
    const record = page.getByRole('article', { name: 'Appointment for Snapshot visitor', exact: true });
    await visible(record.getByText('Original service', { exact: true }));
    await record.getByRole('button', { name: 'Revoke private link', exact: true }).click();
    await visible(privatePage.getByRole('heading', { name: 'Appointment link unavailable' }));
    await count(privatePage.getByText('Snapshot visitor', { exact: true }), 0);
    expect(await visitor.query(api.appointments.privateView, privateArgs)).toBeNull();
    expect(await visitor.query(api.appointments.availability, availabilityArgs)).not.toContain(instant('2030-01-07', '10:30'));
    await record.getByRole('button', { name: 'Reissue private link', exact: true }).click();
    const replacement = record.getByRole('link', { name: 'Replacement private appointment link', exact: true });
    await visible(replacement);
    const replacementHref = await privateHref(replacement);
    const replacementUrl = new URL(replacementHref!, 'http://localhost:3000');
    const replacementToken = new URLSearchParams(replacementUrl.hash.slice(1)).get('token')!;
    expect(replacementToken !== access.token).toBe(true);
    expect(await visitor.query(api.appointments.privateView, privateArgs)).toBeNull();
    await openPrivate(privatePage, replacementUrl.href);
    await visible(privatePage.getByText('Snapshot visitor', { exact: true }));
    await owner.client.mutation(api.capabilities.save, { businessId: owner.businessId, capabilities: { commerce: false, appointments: false, forms: false }, skip: true });
    await owner.client.mutation(api.sites.publish, { businessId: owner.businessId });
    await owner.client.mutation(api.sites.saveHostname, { businessId: owner.businessId, hostname: 'appointment-moved.localhost' });
    await page.reload();
    await visible(page.getByRole('region', { name: 'Confirmed appointments', exact: true }).getByText('Snapshot visitor', { exact: true }));
    await count(page.getByRole('region', { name: 'Appointment settings', exact: true }), 0);
    expect((await visitor.query(api.appointments.catalog, { ...catalogArgs, hostname: 'appointment-moved.localhost' })).page).toEqual([]);
    await expect(visitor.action(api.appointmentLinks.book, { ...context, hostname: 'appointment-moved.localhost', serviceId, startsAt: instant('2030-01-08', '10:00'), visitorName: 'Disabled booking', phone: '9876543210' }).then(() => true)).rejects.toThrow(/not available for online booking/);
    await reloadPrivate(privatePage);
    await visible(privatePage.getByText('Original service', { exact: true }));
    await visible(privatePage.getByText('30 minutes · ₹450.00', { exact: true }));
  } finally { await visitorContext.close(); }
});

test('appointment owner operations and references require active independent ownership; public booking requires matching published context and service', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const contextB = await browser.newContext();
  const outsiderContext = await browser.newContext();
  let restore: (() => Promise<void>) | undefined;
  try {
    const pageB = await contextB.newPage();
    const outsiderPage = await outsiderContext.newPage();
    const a = await prepare(page, 'appointment-scope-a.localhost');
    const b = await prepare(pageB, 'appointment-scope-b.localhost', { role: 'b', publish: false });
    await signIn(outsiderPage, 'outsider');
    await outsiderPage.goto('/dashboard');
    await visible(outsiderPage.getByRole('heading', { name: 'No workspace connected', exact: true }));
    const outsider = await directClient(outsiderPage);
    a.client = await directClient(page);
    b.client = await directClient(pageB);
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    await configured(a, { capacity: 1 });
    await configured(b);
    const serviceA = await publishedService(a, 'Scope A service', 30, 0);
    const serviceB = await publishedService(b, 'Scope B service', 30, 0);
    const draft = await a.client.mutation(api.appointments.saveService, { businessId: a.businessId,
      details: { name: 'Owner secret service draft', description: 'Private service preparation', pricePaise: 1, durationMinutes: 15, afterBufferMinutes: 0 } });
    const paginationOpts = { numItems: 20, cursor: null };
    const aContext = { businessId: a.businessId, hostname: 'appointment-scope-a.localhost' };
    const bContext = { businessId: b.businessId, hostname: 'appointment-scope-b.localhost' };
    const bookingInput = { serviceId: serviceA, startsAt: instant('2030-01-07', '10:00'), visitorName: 'Scoped visitor', phone: '9876543210' };
    expect((await anonymous.query(api.appointments.catalog, { ...bContext, paginationOpts })).page).toEqual([]);
    await expect(anonymous.action(api.appointmentLinks.book, { ...bContext, ...bookingInput, serviceId: serviceB }).then(() => true)).rejects.toThrow(/not available for online booking/);
    await b.client.mutation(api.sites.publish, { businessId: b.businessId });
    expect((await anonymous.query(api.appointments.catalog, { ...bContext, paginationOpts })).page.map(service => service.name)).toEqual(['Scope B service']);
    expect((await anonymous.query(api.appointments.catalog, { ...aContext, businessId: b.businessId, paginationOpts })).page).toEqual([]);
    expect((await anonymous.query(api.appointments.catalog, { ...aContext, paginationOpts })).page.map(service => service.name)).toEqual(['Scope A service']);
    expect(await anonymous.query(api.appointments.availability, { ...aContext, serviceId: draft, date: '2030-01-07', currentMinute: now.getTime() })).toEqual([]);
    await expect(anonymous.action(api.appointmentLinks.book, { ...aContext, ...bookingInput, serviceId: draft }).then(() => true)).rejects.toThrow(/not available for online booking/);
    await expect(anonymous.action(api.appointmentLinks.book, { ...aContext, ...bookingInput, serviceId: serviceB }).then(() => true)).rejects.toThrow(/not available for online booking/);
    await expect(anonymous.action(api.appointmentLinks.book, { ...aContext, ...bookingInput, hostname: 'appointment-scope-b.localhost' }).then(() => true)).rejects.toThrow(/not available for online booking/);
    const access = await anonymous.action(api.appointmentLinks.book, { ...aContext, ...bookingInput });
    const details = { name: 'Unauthorized service', description: '', pricePaise: 0, durationMinutes: 30, afterBufferMinutes: 0 };
    const settings = { timeZone: 'Asia/Kolkata', capacity: 1, durationMinutes: 30, afterBufferMinutes: 0, startSpacingMinutes: 10, minimumNoticeMinutes: 60, horizonDays: 7,
      hours: Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 1020 })) };
    async function denied(client: ConvexHttpClient, businessId: Id<'businesses'>, serviceId: Id<'appointmentServices'>) {
      await expect(client.query(api.appointments.getSettings, { businessId }).then(() => true)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.appointments.ownerServices, { businessId, paginationOpts }).then(() => true)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.appointments.ownerList, { businessId, paginationOpts }).then(() => true)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointments.saveSettings, { businessId, ...settings }).then(() => true)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointments.saveService, { businessId, details }).then(() => true)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointments.publishService, { businessId, serviceId, publish: false }).then(() => true)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointments.revokeLink, { businessId, appointmentId: access.appointmentId }).then(() => true)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.action(api.appointmentLinks.reissue, { businessId, appointmentId: access.appointmentId }).then(() => true)).rejects.toThrow(/Sign in again|unavailable to your account/);
    }
    await denied(a.client, b.businessId, serviceB);
    await denied(b.client, a.businessId, serviceA);
    await denied(anonymous, a.businessId, serviceA);
    await denied(outsider, a.businessId, serviceA);
    for (const [owner, foreignService] of [[a, serviceB], [b, serviceA]] as const) {
      await expect(owner.client.mutation(api.appointments.saveService, { businessId: owner.businessId, serviceId: foreignService, details }).then(() => true)).rejects.toThrow(/Service unavailable in this business/);
      await expect(owner.client.mutation(api.appointments.publishService, { businessId: owner.businessId, serviceId: foreignService, publish: true }).then(() => true)).rejects.toThrow(/Service unavailable in this business/);
    }
    await expect(b.client.mutation(api.appointments.revokeLink, { businessId: b.businessId, appointmentId: access.appointmentId }).then(() => true)).rejects.toThrow(/Appointment unavailable in this business/);
    await expect(b.client.action(api.appointmentLinks.reissue, { businessId: b.businessId, appointmentId: access.appointmentId }).then(() => true)).rejects.toThrow(/Appointment unavailable in this business/);
    await a.client.mutation(api.appointments.publishService, { businessId: a.businessId, serviceId: serviceA, publish: false });
    expect((await anonymous.query(api.appointments.catalog, { ...aContext, paginationOpts })).page).toEqual([]);
    await expect(anonymous.action(api.appointmentLinks.book, { ...aContext, ...bookingInput, startsAt: instant('2030-01-07', '12:00') }).then(() => true)).rejects.toThrow(/not available for online booking/);
    expect(await anonymous.query(api.appointments.privateView, { businessId: a.businessId, ...access })).toMatchObject({ visitorName: 'Scoped visitor', serviceName: 'Scope A service' });
    await a.client.mutation(api.appointments.publishService, { businessId: a.businessId, serviceId: serviceA, publish: true });
    await ownerAccess(a.identity, false); restore = () => ownerAccess(a.identity, true);
    await visible(page.getByRole('heading', { name: 'Workspace unavailable', exact: true }));
    await denied(a.client, a.businessId, serviceA);
    expect((await anonymous.query(api.appointments.catalog, { ...aContext, paginationOpts })).page.map(service => service.name)).toEqual(['Scope A service']);
    expect(await anonymous.query(api.appointments.privateView, { businessId: a.businessId, ...access })).toMatchObject({ status: 'confirmed' });
  } finally {
    if (restore) await restore();
    await outsiderContext.close(); await contextB.close();
  }
});

test('the controlled server clock enforces notice, rolling horizon, local working hours and DST gaps independently of browser time zone', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'appointment-time.localhost');
  await configured(owner, { capacity: 1, durationMinutes: 10, afterBufferMinutes: 10, minimumNoticeMinutes: 60, horizonDays: 1 });
  const serviceId = await publishedService(owner, 'Local time service', null, null, 0);
  const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = { businessId: owner.businessId, hostname: 'appointment-time.localhost' };
  const availability = { ...context, serviceId, date: '2030-01-07', currentMinute: now.getTime() };
  const starts = await visitor.query(api.appointments.availability, availability);
  expect(starts).not.toContain(Date.parse('2030-01-07T04:20:00Z')); // 09:50 local: ten minutes before minimum notice.
  expect(starts).toContain(Date.parse('2030-01-07T04:30:00Z')); // 10:00 local: exactly 60 minutes' notice.
  expect(starts).toContain(Date.parse('2030-01-07T11:10:00Z')); // 16:40: service and buffer end exactly at 17:00.
  expect(starts).not.toContain(Date.parse('2030-01-07T11:20:00Z')); // 16:50: buffer would extend beyond closing.
  const forgedClock = await visitor.query(api.appointments.availability, { ...availability, currentMinute: Date.parse('2030-01-07T02:30:00Z') });
  expect(forgedClock).toContain(Date.parse('2030-01-07T04:20:00Z'));
  const book = (startsAt: number, visitorName: string) => visitor.action(api.appointmentLinks.book, { ...context, serviceId, startsAt, visitorName, phone: '9876543210' });
  await expect(book(Date.parse('2030-01-07T04:20:00Z'), 'Too little notice').then(() => true)).rejects.toThrow(/hours, notice or horizon/);
  await book(Date.parse('2030-01-07T04:30:00Z'), 'Exact notice boundary');
  await expect(book(Date.parse('2030-01-07T11:20:00Z'), 'Buffer beyond closing').then(() => true)).rejects.toThrow(/hours, notice or horizon/);
  const lastDay = await visitor.query(api.appointments.availability, { ...availability, date: '2030-01-08' });
  expect(lastDay).toEqual([Date.parse('2030-01-08T03:30:00Z')]); // 09:00 local: exactly 24 hours from server now.
  await book(Date.parse('2030-01-08T03:30:00Z'), 'Exact horizon boundary');
  await expect(book(Date.parse('2030-01-08T03:40:00Z'), 'Beyond horizon').then(() => true)).rejects.toThrow(/hours, notice or horizon/);
  await configured(owner, { capacity: 1 });
  expect(await visitor.query(api.appointments.availability, { ...availability, date: '2030-01-13' })).toEqual([]);
  await expect(book(Date.parse('2030-01-13T04:30:00Z'), 'Closed Sunday').then(() => true)).rejects.toThrow(/hours, notice or horizon/);
  await expect(configured(owner, { timeZone: 'Invalid/Zone' }).then(() => true)).rejects.toThrow(/valid IANA time zone/);
  await expect(configured(owner, { capacity: 0 }).then(() => true)).rejects.toThrow(/Check capacity/);

  const hours = Array.from({ length: 7 }, (_, i) => i === 0 ? { closed: false, open: 60, close: 240 } : { closed: false, open: 540, close: 1020 });
  await configured(owner, { timeZone: 'America/New_York', capacity: 1, durationMinutes: 30, afterBufferMinutes: 0, startSpacingMinutes: 30, minimumNoticeMinutes: 0, horizonDays: 90, hours });
  await page.reload();
  await value(page.getByRole('region', { name: 'Appointment settings', exact: true }).getByLabel('Business time zone'), 'America/New_York');
  const springStarts = await visitor.query(api.appointments.availability, { ...availability, date: '2030-03-10' });
  expect(springStarts).toEqual([
    Date.parse('2030-03-10T06:00:00Z'), Date.parse('2030-03-10T06:30:00Z'), Date.parse('2030-03-10T07:00:00Z'), Date.parse('2030-03-10T07:30:00Z'),
  ]);
  const visitorContext = await browser.newContext({ timezoneId: 'Asia/Tokyo' });
  try {
    const storefront = await visitorContext.newPage();
    await storefront.clock.setFixedTime(now);
    await storefront.goto('http://appointment-time.localhost:3000');
    await storefront.getByRole('button', { name: 'Choose Local time service' }).click();
    await storefront.getByLabel('Appointment date').fill('2030-03-10');
    await visible(storefront.getByText('All dates and times use America/New_York.', { exact: true }));
    await visible(storefront.getByRole('button', { name: '01:30 GMT-5', exact: true }));
    await count(storefront.getByRole('button', { name: /^02:00(?: |$)/ }), 0);
    await count(storefront.getByRole('button', { name: /^02:30(?: |$)/ }), 0);
    await storefront.getByRole('button', { name: '03:00 GMT-4', exact: true }).click();
    await storefront.getByLabel('Your name').fill('DST visitor');
    await storefront.getByLabel('Phone number').fill('9876543210');
    await storefront.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
    await visible(storefront.getByRole('heading', { name: 'Appointment confirmed', exact: true }));
    await visible(storefront.getByText('10 Mar 2030, 03:00 GMT-4', { exact: true }));
    const booking = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page.find(record => record.visitorName === 'DST visitor');
    expect(booking).toMatchObject({ startsAt: Date.parse('2030-03-10T07:00:00Z'), serviceEndsAt: Date.parse('2030-03-10T07:30:00Z'), timeZone: 'America/New_York' });
    // Sydney's repeated hour is inside the same controlled 90-day horizon.
    // With its earlier occurrence occupied, the later occurrence still needs an offset.
    await configured(owner, { timeZone: 'Australia/Sydney', capacity: 1, durationMinutes: 30, afterBufferMinutes: 0, startSpacingMinutes: 30, minimumNoticeMinutes: 0, horizonDays: 90, hours });
    await book(Date.parse('2030-04-06T15:00:00Z'), 'Earlier repeated hour');
    await storefront.reload();
    await storefront.getByRole('button', { name: 'Choose Local time service' }).click();
    await storefront.getByLabel('Appointment date').fill('2030-04-07');
    const laterFold = storefront.getByRole('button', { name: '02:00 GMT+10', exact: true });
    await visible(laterFold);
    await count(storefront.getByRole('button', { name: '02:00 GMT+11', exact: true }), 0);
    await laterFold.click();
    await storefront.getByLabel('Your name').fill('Later repeated hour');
    await storefront.getByLabel('Phone number').fill('9876543210');
    await storefront.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
    await visible(storefront.getByRole('heading', { name: 'Appointment confirmed', exact: true }));
    await visible(storefront.getByText('7 Apr 2030, 02:00 GMT+10', { exact: true }));
    const repeated = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page.find(record => record.visitorName === 'Later repeated hour');
    expect(repeated).toMatchObject({ startsAt: Date.parse('2030-04-06T16:00:00Z'), serviceEndsAt: Date.parse('2030-04-06T16:30:00Z'), timeZone: 'Australia/Sydney' });
  } finally { await visitorContext.close(); }
});

test('an inquiry date collects information without creating an appointment or consuming actual bookable capacity', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'appointment-inquiry.localhost');
  const capabilities = page.getByRole('region', { name: 'Business capabilities', exact: true });
  await capabilities.getByRole('checkbox', { name: 'Inquiry forms', exact: true }).check();
  await capabilities.getByRole('button', { name: 'Save capabilities', exact: true }).click();
  await visible(capabilities.getByText('Capabilities saved as a draft. Your live website has not changed.', { exact: true }));
  await capabilities.getByRole('button', { name: 'Preview capability draft', exact: true }).click();
  await capabilities.getByRole('button', { name: 'Approve capability draft', exact: true }).click();
  await visible(capabilities.getByText('Capability draft approved. Publish your website to make it public.', { exact: true }));
  const settings = page.getByRole('region', { name: 'Appointment settings', exact: true });
  await settings.getByLabel('Shared concurrent capacity').fill('1');
  await settings.getByLabel('Default duration (minutes)').fill('30');
  await settings.getByLabel('Default after-buffer (minutes)').fill('10');
  await settings.getByLabel('Start-time spacing (minutes)').fill('10');
  await settings.getByRole('button', { name: 'Save appointment settings', exact: true }).click();
  await visible(settings.getByText('Appointment settings saved.', { exact: true }));
  const service = page.getByRole('region', { name: 'New service', exact: true });
  await service.getByLabel('Service name').fill('Appointment after inquiry');
  await service.getByLabel('Price (INR)').fill('300');
  await service.getByRole('button', { name: 'Save service draft', exact: true }).click();
  const saved = page.getByRole('region', { name: 'Service: Appointment after inquiry', exact: true });
  await saved.getByRole('button', { name: 'Publish service', exact: true }).click();
  await visible(saved.getByText('Published', { exact: true }));

  await page.getByRole('link', { name: 'Inquiry forms', exact: true }).first().click();
  await page.getByRole('link', { name: 'Add form', exact: true }).click();
  await page.getByLabel('Form title', { exact: true }).fill('Preferred visit inquiry');
  await page.getByRole('button', { name: 'Add date field', exact: true }).click();
  await page.getByLabel('Field 1 label', { exact: true }).fill('Preferred visit date');
  await page.getByLabel('Field 1 required', { exact: true }).check();
  await page.getByRole('button', { name: 'Save form draft', exact: true }).click();
  await visible(page.getByText('Form draft saved. Publish your website to make it public.', { exact: true }));
  const formPath = new URL(page.url()).pathname;
  await page.goto(`/dashboard/${owner.businessId}`);
  const website = page.getByRole('region', { name: 'Website', exact: true });
  await website.getByLabel('Website template', { exact: true }).selectOption('studio');
  await website.getByLabel('Background color', { exact: true }).fill('#10251e');
  await website.getByLabel('Text color', { exact: true }).fill('#ffffff');
  await website.getByRole('button', { name: 'Save draft', exact: true }).click();
  await visible(website.getByText('Draft saved. Your live website has not changed.', { exact: true }));
  await website.getByRole('button', { name: 'Publish website', exact: true }).click();
  await visible(website.getByText('Website published.', { exact: true }));

  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' });
  try {
    const visitor = await visitors.newPage();
    await visitor.clock.setFixedTime(now);
    await visitor.goto('http://appointment-inquiry.localhost:3000');
    const booking = visitor.getByRole('region', { name: 'Book an appointment', exact: true });
    const card = booking.getByRole('article').filter({ hasText: 'Appointment after inquiry' });
    const heading = booking.getByRole('heading', { name: 'Appointment after inquiry', exact: true });
    expect(await heading.evaluate(element => getComputedStyle(element).color)).not.toBe(await card.evaluate(element => getComputedStyle(element).backgroundColor));
    await booking.getByRole('button', { name: 'Choose Appointment after inquiry', exact: true }).click();
    await booking.getByLabel('Appointment date').fill('2030-01-07');
    await visible(booking.getByRole('button', { name: '10:00', exact: true }));
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const context = { businessId: owner.businessId, hostname: 'appointment-inquiry.localhost' };
    const published = (await anonymous.query(api.appointments.catalog, { ...context, paginationOpts: { numItems: 20, cursor: null } })).page[0];
    const availability = { ...context, serviceId: published.serviceId, date: '2030-01-07', currentMinute: now.getTime() };
    const before = await anonymous.query(api.appointments.availability, availability);
    expect(before).toContain(Date.parse('2030-01-07T04:30:00Z'));
    const inquiry = visitor.getByRole('form', { name: 'Preferred visit inquiry', exact: true });
    await inquiry.getByLabel('Preferred visit date', { exact: false }).fill('2030-01-07');
    await inquiry.getByRole('button', { name: 'Send inquiry', exact: true }).click();
    await visible(visitor.getByRole('region', { name: 'Preferred visit inquiry confirmation', exact: true }));
    await visible(visitor.getByText('Dates collect information only. This inquiry does not place an order or book an appointment.', { exact: true }));
    expect(await anonymous.query(api.appointments.availability, availability)).toEqual(before);
    await page.reload();
    await visible(page.getByRole('region', { name: 'Confirmed appointments', exact: true }).getByText('No confirmed appointments yet.', { exact: true }));
    await page.goto(formPath);
    await page.getByRole('link', { name: 'Review submission', exact: true }).click();
    await visible(page.getByRole('heading', { name: 'Preferred visit inquiry — submission', exact: true }));
    await visible(page.getByText('2030-01-07', { exact: true }));
    await page.reload();
    await visible(page.getByText('2030-01-07', { exact: true }));
    await booking.getByRole('button', { name: '10:00', exact: true }).click();
    await booking.getByLabel('Your name').fill('Actual appointment visitor');
    await booking.getByLabel('Phone number').fill('9876543210');
    await booking.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
    await visible(visitor.getByRole('heading', { name: 'Appointment confirmed', exact: true }));
    await page.goto(`/dashboard/${owner.businessId}`);
    await visible(page.getByRole('region', { name: 'Confirmed appointments', exact: true }).getByText('Actual appointment visitor', { exact: true }));
    const afterBooking = await anonymous.query(api.appointments.availability, availability);
    expect(afterBooking).not.toContain(Date.parse('2030-01-07T04:30:00Z'));
    expect(afterBooking).toContain(Date.parse('2030-01-07T05:10:00Z')); // 10:40 local, after the actual booking's protected interval.
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await visitors.close(); }
});

test.describe('Owner deliberately keeps confirmed commitments', () => {

  test('an owner deliberately keeps booked terms after prospective service changes, with persistent review history and new-booking settings', async ({ page, browser }) => {
    test.setTimeout(120_000);
    const owner = await prepare(page, 'appointment-review.localhost');
    await configured(owner, { capacity: 1 });
    const serviceId = await publishedService(owner, 'Review service', null, null);
    const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const context = { businessId: owner.businessId, hostname: 'appointment-review.localhost' };
    const access = await visitor.action(api.appointmentLinks.book, { ...context, serviceId, startsAt: instant('2030-01-07', '10:00'), visitorName: 'Original commitment', phone: '9876543210' });
    const before = await visitor.query(api.appointments.privateView, { businessId: owner.businessId, ...access });
    await page.reload();
    const editor = page.getByRole('region', { name: 'Service: Review service', exact: true });
    await editor.getByLabel('Price (INR)').fill('900');
    await editor.getByRole('button', { name: 'Save service draft', exact: true }).click();
    await expect(editor.getByText('Service draft saved. Publish it to update the website.', { exact: true })).toBeVisible();
    const record = page.getByRole('article', { name: 'Appointment for Original commitment', exact: true });
    await expect(record.getByText('No current configuration differences.', { exact: true })).toBeVisible();
    await editor.getByRole('button', { name: 'Publish service', exact: true }).click();
    await expect(editor.getByText('Service published.', { exact: true })).toBeVisible();
    const settings = page.getByRole('region', { name: 'Appointment settings', exact: true });
    await settings.getByLabel('Default duration (minutes)').fill('10');
    await settings.getByLabel('Default after-buffer (minutes)').fill('0');
    await settings.getByRole('button', { name: 'Save appointment settings', exact: true }).click();
    await expect(settings.getByText('Appointment settings saved.', { exact: true })).toBeVisible();
    const review = record.getByRole('region', { name: 'Configuration review', exact: true });
    await expect(review.getByText('Service duration: booked 30 minutes; current 10 minutes.', { exact: true })).toBeVisible();
    await expect(review.getByText('After-buffer: booked 10 minutes; current 0 minutes.', { exact: true })).toBeVisible();
    await expect(review.getByText('Price: booked ₹450.00; current ₹900.00.', { exact: true })).toBeVisible();
    await expect(review.getByText('Review required', { exact: true })).toBeVisible();
    await review.getByLabel('Review note').fill('Agreed to honor the original service and price.');
    await review.getByLabel('Keep this appointment and its full protected time').check();
    await review.getByRole('button', { name: 'Keep booked terms and acknowledge', exact: true }).click();
    await expect(review.getByText('Booked terms retained · review acknowledged', { exact: true })).toBeVisible();
    await page.reload();
    await expect(review.getByText('Booked terms retained · review acknowledged', { exact: true })).toBeVisible();
    await review.getByRole('button', { name: 'Review history', exact: true }).click();
    await expect(review.getByText('Agreed to honor the original service and price.', { exact: true })).toBeVisible();
    await expect(review.getByText('Acknowledged by owner', { exact: true })).toBeVisible();
    const available = await visitor.query(api.appointments.availability, { ...context, serviceId, date: '2030-01-07', currentMinute: now.getTime() });
    expect(available).not.toContain(instant('2030-01-07', '10:30'));
    expect(available).toContain(instant('2030-01-07', '10:40'));
    const visitors = await browser.newContext();
    try {
      const storefront = await visitors.newPage();
      await storefront.clock.setFixedTime(now);
      await storefront.goto('http://appointment-review.localhost:3000');
      await storefront.getByRole('button', { name: 'Choose Review service' }).click();
      await storefront.getByLabel('Appointment date').fill('2030-01-07');
      await expect(storefront.getByRole('button', { name: '10:30', exact: true })).toHaveCount(0);
      await storefront.getByRole('button', { name: '10:40', exact: true }).click();
      await storefront.getByLabel('Your name').fill('New terms visitor');
      await storefront.getByLabel('Phone number').fill('9876543210');
      await storefront.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
      await expect(storefront.getByText('10 minutes · ₹900.00', { exact: true })).toBeVisible();
      await openPrivate(storefront, `http://localhost:3000/appointment#${new URLSearchParams({ businessId: owner.businessId, ...access })}`);
      await expect(storefront.getByText('30 minutes · ₹450.00', { exact: true })).toBeVisible();
    } finally { await visitors.close(); }
    expect(await visitor.query(api.appointments.privateView, { businessId: owner.businessId, ...access })).toEqual(before);
    await editor.getByLabel('Price (INR)').fill('1000');
    await editor.getByRole('button', { name: 'Save service draft', exact: true }).click();
    await expect(editor.getByText('Service draft saved. Publish it to update the website.', { exact: true })).toBeVisible();
    await editor.getByRole('button', { name: 'Publish service', exact: true }).click();
    await expect(review.getByText('Review required', { exact: true })).toBeVisible();
  });

  test('configuration acknowledgements reject stale conditions, foreign references and inactive owners, and concurrent retries record one deliberate decision', async ({ page, browser }) => {
    test.setTimeout(120_000);
    const a = await prepare(page, 'appointment-review-scope-a.localhost');
    await configured(a);
    const serviceA = await publishedService(a, 'Review scope A', null, null);
    const otherContext = await browser.newContext();
    const outsiderContext = await browser.newContext();
    let restore: (() => Promise<void>) | undefined;
    try {
      const otherPage = await otherContext.newPage();
      const b = await prepare(otherPage, 'appointment-review-scope-b.localhost', { role: 'b' });
      await configured(b);
      const serviceB = await publishedService(b, 'Review scope B', null, null);
      const outsiderPage = await outsiderContext.newPage();
      await signIn(outsiderPage, 'outsider');
      const outsider = await directClient(outsiderPage);
      const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
      const appointmentA = await anonymous.action(api.appointmentLinks.book, { businessId: a.businessId, hostname: 'appointment-review-scope-a.localhost', serviceId: serviceA,
        startsAt: instant('2030-01-07', '10:00'), visitorName: 'Private review A', phone: '9876543210' });
      const appointmentB = await anonymous.action(api.appointmentLinks.book, { businessId: b.businessId, hostname: 'appointment-review-scope-b.localhost', serviceId: serviceB,
        startsAt: instant('2030-01-07', '10:00'), visitorName: 'Private review B', phone: '9876543210' });
      async function price(owner: typeof a, serviceId: typeof serviceA, name: string, pricePaise: number) {
        await owner.client.mutation(api.appointments.saveService, { businessId: owner.businessId, serviceId, details: { name, description: `${name} details`, durationMinutes: null, afterBufferMinutes: null, pricePaise } });
        await owner.client.mutation(api.appointments.publishService, { businessId: owner.businessId, serviceId, publish: true });
      }
      await price(a, serviceA, 'Review scope A', 90000);
      await price(b, serviceB, 'Review scope B', 90000);
      const refA = { businessId: a.businessId, appointmentId: appointmentA.appointmentId };
      const refB = { businessId: b.businessId, appointmentId: appointmentB.appointmentId };
      const reviewA = await a.client.query(api.appointmentConflicts.inspect, { ...refA, currentMinute: now.getTime() });
      const reviewB = await b.client.query(api.appointmentConflicts.inspect, { ...refB, currentMinute: now.getTime() });
      const acknowledgement = { reviewKey: reviewA.reviewKey, note: 'Honor the agreed price.', keepCommitment: true };
      async function denied(client: ConvexHttpClient, reference: typeof refA, pattern = /Sign in again|unavailable to your account/) {
        await expect(client.query(api.appointmentConflicts.inspect, { ...reference, currentMinute: now.getTime() })).rejects.toThrow(pattern);
        await expect(client.query(api.appointmentConflicts.history, { ...reference, paginationOpts: { numItems: 5, cursor: null } })).rejects.toThrow(pattern);
        await expect(client.mutation(api.appointmentConflicts.acknowledge, { ...reference, ...acknowledgement })).rejects.toThrow(pattern);
      }
      await denied(b.client, refA);
      await denied(a.client, refB);
      await denied(anonymous, refA);
      await denied(outsider, refA);
      await denied(a.client, { ...refA, appointmentId: appointmentB.appointmentId }, /Appointment unavailable in this business/);
      await denied(b.client, { ...refB, appointmentId: appointmentA.appointmentId }, /Appointment unavailable in this business/);
      await expect(a.client.mutation(api.appointmentConflicts.acknowledge, { ...refA, ...acknowledgement, reviewKey: reviewB.reviewKey })).rejects.toThrow(/configuration changed/);
      await expect(a.client.mutation(api.appointmentConflicts.acknowledge, { ...refA, ...acknowledgement, note: '   ' })).rejects.toThrow(/enter a review note/);
      await expect(a.client.mutation(api.appointmentConflicts.acknowledge, { ...refA, ...acknowledgement, keepCommitment: false })).rejects.toThrow(/Confirm that the full booking is retained/);
      await price(a, serviceA, 'Review scope A', 100000);
      await expect(a.client.mutation(api.appointmentConflicts.acknowledge, { ...refA, ...acknowledgement })).rejects.toThrow(/configuration changed/);
      const fresh = await a.client.query(api.appointmentConflicts.inspect, { ...refA, currentMinute: now.getTime() });
      await Promise.all([
        a.client.mutation(api.appointmentConflicts.acknowledge, { ...refA, ...acknowledgement, reviewKey: fresh.reviewKey }),
        a.client.mutation(api.appointmentConflicts.acknowledge, { ...refA, ...acknowledgement, reviewKey: fresh.reviewKey }),
      ]);
      const history = await a.client.query(api.appointmentConflicts.history, { ...refA, paginationOpts: { numItems: 5, cursor: null } });
      expect(history.page).toHaveLength(1);
      expect(history.page[0]).toMatchObject({ note: 'Honor the agreed price.', acknowledgedAt: now.getTime(),
        retainedInterval: { startsAt: instant('2030-01-07', '10:00'), serviceEndsAt: instant('2030-01-07', '10:30'), protectedEndsAt: instant('2030-01-07', '10:40'), timeZone: 'Asia/Kolkata' },
        currentPolicy: { capacity: 2, timeZone: 'Asia/Kolkata' },
        issues: [{ kind: 'price', severity: 'review', message: 'Price: booked ₹450.00; current ₹1000.00.' }] });
      expect(history.page[0].acknowledgedBy).toBeTruthy();
      expect(await b.client.query(api.appointmentConflicts.history, { ...refB, paginationOpts: { numItems: 5, cursor: null } })).toMatchObject({ page: [] });
      expect(await anonymous.query(api.appointments.privateView, { businessId: a.businessId, ...appointmentA })).toMatchObject({ pricePaise: 45000, status: 'confirmed' });
      await ownerAccess(a.identity, false); restore = () => ownerAccess(a.identity, true);
      await denied(a.client, refA);
    } finally {
      if (restore) await restore();
      await otherContext.close(); await outsiderContext.close();
    }
  });

  test('resource conflicts remain visible after acknowledgement, and reduced capacity protects every original mixed-duration commitment', async ({ page, browser }) => {
    test.setTimeout(120_000);
    const owner = await prepare(page, 'appointment-resource-review.localhost');
    await configured(owner);
    const long = await publishedService(owner, 'Preserved long service', 60, 10);
    const short = await publishedService(owner, 'Preserved short service', 30, 10);
    const future = await publishedService(owner, 'Current default service', null, null);
    const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const context = { businessId: owner.businessId, hostname: 'appointment-resource-review.localhost' };
    const book = (serviceId: Id<'appointmentServices'>, time: string, visitorName: string) => visitor.action(api.appointmentLinks.book,
      { ...context, serviceId, startsAt: instant('2030-01-07', time), visitorName, phone: '9876543210' });
    const originalLong = await book(long, '10:00', 'Long protected visitor');
    const originalShort = await book(short, '10:40', 'Short protected visitor');
    await page.reload();
    const settings = page.getByRole('region', { name: 'Appointment settings', exact: true });
    await settings.getByLabel('Shared concurrent capacity').fill('1');
    await settings.getByLabel('Default duration (minutes)').fill('10');
    await settings.getByLabel('Default after-buffer (minutes)').fill('0');
    await settings.getByLabel('Monday closing').fill('11:00');
    await settings.getByRole('button', { name: 'Save appointment settings', exact: true }).click();
    await expect(settings.getByText('Appointment settings saved.', { exact: true })).toBeVisible();
    const longRecord = page.getByRole('article', { name: 'Appointment for Long protected visitor', exact: true });
    const shortRecord = page.getByRole('article', { name: 'Appointment for Short protected visitor', exact: true });
    const review = longRecord.getByRole('region', { name: 'Configuration review', exact: true });
    await expect(review.getByText('Resource conflict · review required', { exact: true })).toBeVisible();
    await expect(review.getByText('The full booked interval is outside current business working hours.', { exact: false })).toBeVisible();
    await expect(review.getByText('Preserved commitments exceed current shared capacity of 1.', { exact: false })).toBeVisible();
    await expect(shortRecord.getByText('Preserved commitments exceed current shared capacity of 1.', { exact: false })).toBeVisible();
    await review.getByText('Booked admission policy', { exact: true }).click();
    await expect(review.getByText('Booked model: capacity · Booked capacity: 2 · Booked time zone: Asia/Kolkata', { exact: true })).toBeVisible();
    await expect(review.getByText('Monday: 09:00–17:00', { exact: true })).toBeVisible();
    await review.getByLabel('Review note').fill('Keep both original appointments while arranging adequate resources.');
    await review.getByLabel('Keep this appointment and its full protected time').check();
    await review.getByRole('button', { name: 'Keep booked terms and acknowledge', exact: true }).click();
    await expect(review.getByText('Resource conflict remains · owner acknowledged', { exact: true })).toBeVisible();
    await page.reload();
    await expect(review.getByText('Resource conflict remains · owner acknowledged', { exact: true })).toBeVisible();
    await expect(book(future, '10:50', 'Cannot consume preserved overlap')).rejects.toThrow(/no longer available/);
    await settings.getByLabel('Monday closing').fill('17:00');
    await settings.getByRole('button', { name: 'Save appointment settings', exact: true }).click();
    await expect(settings.getByText('Appointment settings saved.', { exact: true })).toBeVisible();
    await expect(review.getByText('The full booked interval is outside current business working hours.', { exact: false })).toHaveCount(0);
    await expect(review.getByText('Preserved commitments exceed current shared capacity of 1.', { exact: false })).toBeVisible();
    await expect(book(future, '11:10', 'Cannot consume remaining short buffer')).rejects.toThrow(/no longer available/);
    const starts = await visitor.query(api.appointments.availability, { ...context, serviceId: future, date: '2030-01-07', currentMinute: now.getTime() });
    expect(starts).not.toContain(instant('2030-01-07', '11:10'));
    expect(starts).toContain(instant('2030-01-07', '11:20'));
    const visitors = await browser.newContext();
    try {
      const storefront = await visitors.newPage();
      await storefront.clock.setFixedTime(now);
      await storefront.goto('http://appointment-resource-review.localhost:3000');
      await storefront.getByRole('button', { name: 'Choose Current default service' }).click();
      await storefront.getByLabel('Appointment date').fill('2030-01-07');
      await expect(storefront.getByRole('button', { name: '11:10', exact: true })).toHaveCount(0);
      await storefront.getByRole('button', { name: '11:20', exact: true }).click();
      await storefront.getByLabel('Your name').fill('Safe adjacent visitor');
      await storefront.getByLabel('Phone number').fill('9876543210');
      await storefront.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
      await expect(storefront.getByText('10 minutes · ₹450.00', { exact: true })).toBeVisible();
      await openPrivate(storefront, `http://localhost:3000/appointment#${new URLSearchParams({ businessId: owner.businessId, ...originalLong })}`);
      await expect(storefront.getByText('60 minutes · ₹450.00', { exact: true })).toBeVisible();
    } finally { await visitors.close(); }
    expect(await visitor.query(api.appointments.privateView, { businessId: owner.businessId, ...originalLong })).toMatchObject({ durationMinutes: 60, startsAt: instant('2030-01-07', '10:00'), serviceEndsAt: instant('2030-01-07', '11:00'), status: 'confirmed' });
    expect(await visitor.query(api.appointments.privateView, { businessId: owner.businessId, ...originalShort })).toMatchObject({ durationMinutes: 30, startsAt: instant('2030-01-07', '10:40'), serviceEndsAt: instant('2030-01-07', '11:10'), status: 'confirmed' });
    await settings.getByLabel('Shared concurrent capacity').fill('2');
    await settings.getByRole('button', { name: 'Save appointment settings', exact: true }).click();
    await expect(settings.getByText('Appointment settings saved.', { exact: true })).toBeVisible();
    await expect(review.getByText('No current configuration differences.', { exact: true })).toBeVisible();
    await review.getByRole('button', { name: 'Review history', exact: true }).click();
    await expect(review.getByText('Keep both original appointments while arranging adequate resources.', { exact: true })).toBeVisible();
    const records = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page;
    expect(records.find(row => row.appointmentId === originalLong.appointmentId)).toMatchObject({ protectedEndsAt: instant('2030-01-07', '11:10'), afterBufferMinutes: 10 });
    expect(records.find(row => row.appointmentId === originalShort.appointmentId)).toMatchObject({ protectedEndsAt: instant('2030-01-07', '11:20'), afterBufferMinutes: 10 });
  });

  test('staff conflicts preserve the original person and buffer without treating independent calendars as a shared pool', async ({ page, browser }) => {
    test.setTimeout(120_000);
    const owner = await prepare(page, 'appointment-staff-review.localhost');
    await configured(owner, { model: 'staff', capacity: 1 });
    const serviceId = await publishedService(owner, 'Staff review service', null, null);
    const hours = Array.from({ length: 7 }, (_, i) => ({ closed: i === 0, open: 540, close: 1020 }));
    const staffId = await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, name: 'Booked Asha', active: true, serviceIds: [serviceId], hours });
    const otherId = await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, name: 'Other Bela', active: true, serviceIds: [serviceId], hours });
    const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const context = { businessId: owner.businessId, hostname: 'appointment-staff-review.localhost' };
    const book = (person: typeof staffId, time: string, visitorName: string) => visitor.action(api.appointmentLinks.book,
      { ...context, serviceId, staffId: person, startsAt: instant('2030-01-07', time), visitorName, phone: '9876543210' });
    const access = await book(staffId, '10:00', 'Original staff commitment');
    await book(otherId, '10:00', 'Independent staff commitment');
    await page.reload();
    const original = page.getByRole('article', { name: 'Appointment for Original staff commitment', exact: true });
    const independent = page.getByRole('article', { name: 'Appointment for Independent staff commitment', exact: true });
    const review = original.getByRole('region', { name: 'Configuration review', exact: true });
    await expect(review.getByText('No current configuration differences.', { exact: true })).toBeVisible();
    await expect(independent.getByText('No current configuration differences.', { exact: true })).toBeVisible();
    const staff = page.getByRole('region', { name: 'Staff: Booked Asha', exact: true });
    await staff.getByLabel('Monday closing', { exact: true }).fill('10:30');
    await staff.getByRole('button', { name: 'Save bookable staff', exact: true }).click();
    await expect(staff.getByText('Bookable staff saved. Existing appointments are preserved.', { exact: true })).toBeVisible();
    await expect(review.getByText('The full booked interval is outside current booked staff working hours.', { exact: false })).toBeVisible();
    await expect(independent.getByText('No current configuration differences.', { exact: true })).toBeVisible();
    await review.getByText('Booked admission policy', { exact: true }).click();
    await expect(review.getByRole('region', { name: 'Booked staff working hours', exact: true }).getByText('Monday: 09:00–17:00', { exact: true })).toBeVisible();
    await staff.getByRole('checkbox', { name: 'Staff review service', exact: true }).uncheck();
    await staff.getByRole('button', { name: 'Save bookable staff', exact: true }).click();
    await expect(review.getByText('The booked staff member is no longer eligible for this service.', { exact: false })).toBeVisible();
    await staff.getByRole('checkbox', { name: 'Staff review service', exact: true }).check();
    await staff.getByLabel('Monday closing', { exact: true }).fill('17:00');
    await staff.getByLabel('Staff name', { exact: true }).fill('Future Asha');
    await staff.getByRole('button', { name: 'Save bookable staff', exact: true }).click();
    const renamed = page.getByRole('region', { name: 'Staff: Future Asha', exact: true });
    await expect(renamed.getByText('Bookable staff saved. Existing appointments are preserved.', { exact: true })).toBeVisible();
    await expect(review.getByText('No current configuration differences.', { exact: true })).toBeVisible();
    await owner.client.mutation(api.appointments.saveService, { businessId: owner.businessId, serviceId, details: { name: 'Staff review service', description: 'Staff review service details', durationMinutes: 10, afterBufferMinutes: 0, pricePaise: 90000 } });
    await owner.client.mutation(api.appointments.publishService, { businessId: owner.businessId, serviceId, publish: true });
    await review.getByLabel('Review note').fill('Honor the original person, duration, price and buffer.');
    await review.getByLabel('Keep this appointment and its full protected time').check();
    await review.getByRole('button', { name: 'Keep booked terms and acknowledge', exact: true }).click();
    await expect(review.getByText('Booked terms retained · review acknowledged', { exact: true })).toBeVisible();
    const availability = { ...context, serviceId, date: '2030-01-07', currentMinute: now.getTime() };
    expect(await visitor.query(api.appointments.availability, { ...availability, staffId })).not.toContain(instant('2030-01-07', '10:30'));
    expect(await visitor.query(api.appointments.availability, { ...availability, staffId })).toContain(instant('2030-01-07', '10:40'));
    await expect(book(staffId, '10:30', 'Cannot consume original staff buffer')).rejects.toThrow(/no longer available/);
    const visitors = await browser.newContext();
    try {
      const storefront = await visitors.newPage(); await storefront.clock.setFixedTime(now);
      await storefront.goto('http://appointment-staff-review.localhost:3000');
      await storefront.getByRole('button', { name: 'Choose Staff review service', exact: true }).click();
      await storefront.getByLabel('Appointment date').fill('2030-01-07');
      await storefront.getByLabel('Choose staff', { exact: true }).selectOption({ label: 'Other Bela' });
      await expect(storefront.getByRole('button', { name: '10:30', exact: true })).toHaveCount(0);
      await storefront.getByRole('button', { name: '10:40', exact: true }).click();
      await storefront.getByLabel('Your name').fill('New staff terms visitor');
      await storefront.getByLabel('Phone number').fill('9876543210');
      await storefront.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
      await expect(storefront.getByText('10 minutes · ₹900.00', { exact: true })).toBeVisible();
      await openPrivate(storefront, `http://localhost:3000/appointment#${new URLSearchParams({ businessId: owner.businessId, ...access })}`);
      await expect(storefront.getByText('Booked Asha', { exact: true })).toBeVisible();
      await expect(storefront.getByText('30 minutes · ₹450.00', { exact: true })).toBeVisible();
    } finally { await visitors.close(); }
    await renamed.getByRole('button', { name: 'Remove from new bookings', exact: true }).click();
    await expect(review.getByText('The booked staff member has been removed from new bookings.', { exact: false })).toBeVisible();
    await review.getByLabel('Review note').fill('Keep the original assigned person while resolving removal.');
    await review.getByLabel('Keep this appointment and its full protected time').check();
    await review.getByRole('button', { name: 'Keep booked terms and acknowledge', exact: true }).click();
    await expect(review.getByText('Resource conflict remains · owner acknowledged', { exact: true })).toBeVisible();
    expect(await visitor.query(api.appointments.availability, { ...availability, staffId })).toEqual([]);
    expect(await visitor.query(api.appointments.availability, { ...availability, staffId: otherId })).toContain(instant('2030-01-07', '12:00'));
    await expect(book(staffId, '12:00', 'Cannot implicitly replace removed person')).rejects.toThrow(/hours, notice or horizon/);
    await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, staffId, name: 'Future Asha', active: true, serviceIds: [serviceId], hours });
    await expect(review.getByText('Resource conflict:', { exact: true })).toHaveCount(0);
    const record = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page.find(row => row.appointmentId === access.appointmentId);
    expect(record).toMatchObject({ staffId, staffName: 'Booked Asha', schedulingModel: 'staff', durationMinutes: 30, afterBufferMinutes: 10, pricePaise: 45000, protectedEndsAt: instant('2030-01-07', '10:40') });
  });

  for (const model of ['capacity', 'staff'] as const) test(`prospective blocks retain website, phone and walk-in commitments in ${model} scheduling`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    const hostname = `appointment-block-review-${model}.localhost`;
    const owner = await prepare(page, hostname);
    await configured(owner, { model, capacity: 1 });
    const serviceId = await publishedService(owner, 'Protected manual service', null, null);
    const staffId = model === 'staff' ? await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, name: 'Assigned person', active: true,
      serviceIds: [serviceId], hours: Array.from({ length: 7 }, (_, i) => ({ closed: i === 0, open: 540, close: 1020 })) }) : undefined;
    const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const context = { businessId: owner.businessId, hostname };
    const website = await visitor.action(api.appointmentLinks.book, { ...context, serviceId, staffId, startsAt: instant('2030-01-07', '10:00'), visitorName: 'Website protected visitor', phone: '9876543210' });
    const phoneId = await owner.client.mutation(api.appointmentManual.book, { businessId: owner.businessId, serviceId, staffId, source: 'phone', localStartsAt: '2030-01-07T11:00', visitorName: 'Phone protected visitor', phone: '9876543210' });
    const walkInId = await owner.client.mutation(api.appointmentManual.book, { businessId: owner.businessId, serviceId, staffId, source: 'walk-in', localStartsAt: '2030-01-07T12:00' });
    const privatePhone = await owner.client.action(api.appointmentLinks.reissue, { businessId: owner.businessId, appointmentId: phoneId });
    const weeklyId = await owner.client.mutation(api.appointmentAvailability.addBreak, { businessId: owner.businessId, weekday: 1, open: 630, close: 640 });
    const timeOffId = await owner.client.mutation(api.appointmentAvailability.addTimeOff, { businessId: owner.businessId, localStartsAt: '2030-01-07T11:30', localEndsAt: '2030-01-07T12:10', note: 'Owner-private resource plan' });
    await page.reload();
    const websiteRecord = page.getByRole('article', { name: 'Appointment for Website protected visitor', exact: true });
    const phoneRecord = page.getByRole('article', { name: 'Appointment for Phone protected visitor', exact: true });
    const walkInRecord = page.getByRole('article', { name: 'Appointment for Unnamed visitor', exact: true });
    for (const record of [websiteRecord, phoneRecord, walkInRecord]) {
      await expect(record.getByText('The full booked interval overlaps a current break or time off.', { exact: false })).toBeVisible();
    }
    await expect(phoneRecord.getByText(/^Source: phone/)).toBeVisible();
    await expect(walkInRecord.getByText(/^Source: walk-in/)).toBeVisible();
    expect((await owner.client.query(api.appointmentConflicts.inspect, { businessId: owner.businessId, appointmentId: phoneId, currentMinute: now.getTime() })).bookingPolicy).toMatchObject({ model, capacity: 1, timeZone: 'Asia/Kolkata', durationMinutes: 30, afterBufferMinutes: 10 });
    const review = phoneRecord.getByRole('region', { name: 'Configuration review', exact: true });
    await review.getByLabel('Review note').fill('Honor the full phone commitment despite the new block.');
    await review.getByLabel('Keep this appointment and its full protected time').check();
    await review.getByRole('button', { name: 'Keep booked terms and acknowledge', exact: true }).click();
    await expect(review.getByText('Resource conflict remains · owner acknowledged', { exact: true })).toBeVisible();
    await owner.client.mutation(api.appointmentAvailability.remove, { businessId: owner.businessId, blockId: weeklyId });
    await owner.client.mutation(api.appointmentAvailability.remove, { businessId: owner.businessId, blockId: timeOffId });
    await expect(review.getByText('No current configuration differences.', { exact: true })).toBeVisible();
    await owner.client.mutation(api.appointments.saveService, { businessId: owner.businessId, serviceId, details: { name: 'Protected manual service', description: 'Protected manual service details', durationMinutes: 10, afterBufferMinutes: 0, pricePaise: 90000 } });
    await owner.client.mutation(api.appointments.publishService, { businessId: owner.businessId, serviceId, publish: true });
    const availability = { ...context, serviceId, staffId, date: '2030-01-07', currentMinute: now.getTime() };
    const starts = await visitor.query(api.appointments.availability, availability);
    expect(starts).not.toContain(instant('2030-01-07', '10:30'));
    expect(starts).not.toContain(instant('2030-01-07', '11:30'));
    expect(starts).not.toContain(instant('2030-01-07', '12:30'));
    expect(starts).toContain(instant('2030-01-07', '11:40'));
    const visitors = await browser.newContext();
    try {
      const storefront = await visitors.newPage(); await storefront.clock.setFixedTime(now);
      await storefront.goto(`http://${hostname}:3000`);
      await storefront.getByRole('button', { name: 'Choose Protected manual service', exact: true }).click();
      await storefront.getByLabel('Appointment date').fill('2030-01-07');
      if (model === 'staff') await storefront.getByLabel('Choose staff', { exact: true }).selectOption({ label: 'Assigned person' });
      await expect(storefront.getByRole('button', { name: '11:30', exact: true })).toHaveCount(0);
      await storefront.getByRole('button', { name: '11:40', exact: true }).click();
      await storefront.getByLabel('Your name').fill('New website settings visitor'); await storefront.getByLabel('Phone number').fill('9876543210');
      await storefront.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
      await expect(storefront.getByText('10 minutes · ₹900.00', { exact: true })).toBeVisible();
      await openPrivate(storefront, `http://localhost:3000/appointment#${new URLSearchParams({ businessId: owner.businessId, ...privatePhone })}`);
      await expect(storefront.getByText('30 minutes · ₹450.00', { exact: true })).toBeVisible();
    } finally { await visitors.close(); }
    expect(await visitor.query(api.appointments.privateView, { businessId: owner.businessId, ...website })).toMatchObject({ durationMinutes: 30, pricePaise: 45000, startsAt: instant('2030-01-07', '10:00'), status: 'confirmed' });
    const records = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page;
    expect(records.find(row => row.appointmentId === phoneId)).toMatchObject({ source: 'phone', durationMinutes: 30, afterBufferMinutes: 10, pricePaise: 45000, protectedEndsAt: instant('2030-01-07', '11:40') });
    expect(records.find(row => row.appointmentId === walkInId)).toMatchObject({ source: 'walk-in', durationMinutes: 30, afterBufferMinutes: 10, protectedEndsAt: instant('2030-01-07', '12:40') });
    const history = await owner.client.query(api.appointmentConflicts.history, { businessId: owner.businessId, appointmentId: phoneId, paginationOpts: { numItems: 5, cursor: null } });
    expect(history.page[0]).toMatchObject({ resourceBlocks: [{ start: instant('2030-01-07', '11:30'), end: instant('2030-01-07', '12:10') }], retainedInterval: { startsAt: instant('2030-01-07', '11:00'), protectedEndsAt: instant('2030-01-07', '11:40') } });
  });

});

test('private cancellation strictly precedes the configured cutoff, releases protection once and gives owners an exception path', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'appointment-changes.localhost');
  await configured(owner, { capacity: 3, minimumNoticeMinutes: 0 });
  const settings = page.getByRole('region', { name: 'Appointment settings', exact: true });
  await settings.getByLabel('Visitor change cutoff (minutes)').fill('60');
  await settings.getByRole('button', { name: 'Save appointment settings', exact: true }).click();
  await visible(settings.getByText('Appointment settings saved.', { exact: true }));
  const serviceId = await publishedService(owner, 'Changeable service', 30, 10);
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = { businessId: owner.businessId, hostname: 'appointment-changes.localhost' };
  const book = (time: string, visitorName: string) => anonymous.action(api.appointmentLinks.book, { ...context, serviceId, startsAt: instant('2030-01-07', time), visitorName, phone: '9876543210' });
  const before = await book('10:10', 'Before cutoff');
  const at = await book('10:00', 'At cutoff');
  const after = await book('09:50', 'After cutoff');
  const websiteBookings = async () => (await (await directClient(page)).query(api.analytics.conversions, { businessId: owner.businessId, days: 30, throughDay: Math.floor(Date.now() / 86_400_000), workflow: 'appointments' })).count;
  expect(await websiteBookings()).toBe(3);
  const visitorContext = await browser.newContext();
  try {
    const visitor = await visitorContext.newPage();
    await visitor.clock.setFixedTime(now);
    const visit = (access: typeof before) => openPrivate(visitor, `http://localhost:3000/appointment#${new URLSearchParams({ businessId: owner.businessId, ...access })}`);
    await visit(before);
    await visitor.getByRole('button', { name: 'Cancel appointment', exact: true }).click();
    await visible(visitor.getByRole('heading', { name: 'Appointment cancelled', exact: true }));
    await reloadPrivate(visitor);
    await visible(visitor.getByRole('heading', { name: 'Appointment cancelled', exact: true }));
    expect(await websiteBookings()).toBe(3);
    for (const access of [at, after]) {
      await visit(access);
      await visible(visitor.getByText('The visitor change cutoff has passed. Contact the business to cancel or reschedule.', { exact: true }));
      await visible(visitor.getByText('Call 9876543210', { exact: true }));
      await count(visitor.getByRole('button', { name: 'Cancel appointment', exact: true }), 0);
      await expect(anonymous.mutation(api.appointmentChanges.cancel, { businessId: owner.businessId, ...access, expectedVersion: 0 })).rejects.toThrow(/cutoff has passed/);
      await expect(anonymous.mutation(api.appointmentChanges.reschedule, { businessId: owner.businessId, ...access, expectedVersion: 0, startsAt: instant('2030-01-08', '10:00') })).rejects.toThrow(/cutoff has passed/);
    }
    await page.reload();
    const record = page.getByRole('article', { name: 'Appointment for At cutoff', exact: true });
    await record.getByRole('button', { name: 'Cancel appointment as owner', exact: true }).click();
    await visible(record.getByText('Status: Cancelled', { exact: true }));
    await owner.client.mutation(api.appointmentChanges.ownerCancel, { businessId: owner.businessId, appointmentId: after.appointmentId, expectedVersion: 0 });
    expect(await websiteBookings()).toBe(3);
    await configured(owner, { capacity: 1, minimumNoticeMinutes: 0 });
    const availability = { ...context, serviceId, date: '2030-01-07', currentMinute: now.getTime() };
    expect(await anonymous.query(api.appointments.availability, availability)).toContain(instant('2030-01-07', '10:10'));
    await book('10:10', 'Replacement commitment');
    await anonymous.mutation(api.appointmentChanges.cancel, { businessId: owner.businessId, ...before, expectedVersion: 0 });
    expect(await anonymous.query(api.appointments.privateView, { businessId: owner.businessId, ...before })).toMatchObject({ status: 'cancelled', changeVersion: 1 });
    expect(await websiteBookings()).toBe(4);
    expect(await anonymous.query(api.appointments.availability, availability)).not.toContain(instant('2030-01-07', '10:10'));
    await configured(owner, { capacity: 1, minimumNoticeMinutes: 0, changeCutoffMinutes: 0 });
    const atStart = await book('09:00', 'Zero cutoff at start');
    await expect(anonymous.mutation(api.appointmentChanges.cancel, { businessId: owner.businessId, ...atStart, expectedVersion: 0 })).rejects.toThrow(/cutoff has passed/);
    await expect(anonymous.mutation(api.appointmentChanges.reschedule, { businessId: owner.businessId, ...atStart, expectedVersion: 0, startsAt: instant('2030-01-08', '10:00') })).rejects.toThrow(/cutoff has passed/);
  } finally { await visitorContext.close(); }
});

test('private rescheduling keeps booked service snapshots and atomically competes with public bookings without losing the original', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'appointment-moves.localhost');
  await configured(owner, { capacity: 1 });
  const serviceId = await publishedService(owner, 'Booked service', 30, 10, 45000);
  const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const another = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = { businessId: owner.businessId, hostname: 'appointment-moves.localhost' };
  const originalStart = instant('2030-01-07', '11:00');
  const access = await visitor.action(api.appointmentLinks.book, { ...context, serviceId, startsAt: originalStart, visitorName: 'Moving visitor', phone: '9876543210' });
  const privateArgs = { businessId: owner.businessId, ...access };
  const websiteBookings = async () => (await (await directClient(page)).query(api.analytics.conversions, { businessId: owner.businessId, days: 30, throughDay: Math.floor(Date.now() / 86_400_000), workflow: 'appointments' })).count;
  expect(await websiteBookings()).toBe(1);
  await owner.client.mutation(api.appointments.saveService, { businessId: owner.businessId, serviceId, details: { name: 'Future service', description: 'New commercial terms', pricePaise: 90000, durationMinutes: 60, afterBufferMinutes: 20 } });
  await owner.client.mutation(api.appointments.publishService, { businessId: owner.businessId, serviceId, publish: true });
  const visitorContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const privatePage = await visitorContext.newPage();
    await privatePage.clock.setFixedTime(now);
    await openPrivate(privatePage, `http://localhost:3000/appointment#${new URLSearchParams(privateArgs)}`);
    const manage = privatePage.getByRole('region', { name: 'Manage appointment', exact: true });
    await visible(manage.getByLabel('New appointment date', { exact: true }));
    await manage.getByLabel('New appointment date', { exact: true }).fill('2030-01-07');
    await manage.getByRole('button', { name: '14:00', exact: true }).click();
    await manage.getByRole('button', { name: 'Reschedule appointment', exact: true }).click();
    await visible(privatePage.getByText('7 Jan 2030, 14:00 GMT+5:30', { exact: true }));
    await visible(privatePage.getByText('Booked service', { exact: true }));
    await visible(privatePage.getByText('30 minutes · ₹450.00', { exact: true }));
    expect(await privatePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const saved = await visitor.query(api.appointments.privateView, privateArgs);
    expect(saved).toMatchObject({ startsAt: instant('2030-01-07', '14:00'), serviceEndsAt: instant('2030-01-07', '14:30'), changeVersion: 1, status: 'confirmed' });
    const move = (client: ConvexHttpClient, startsAt: number, expectedVersion: number) => client.mutation(api.appointmentChanges.reschedule, { ...privateArgs, startsAt, expectedVersion });
    // Response-loss retry neither moves again nor increments the version again.
    await move(another, instant('2030-01-07', '14:00'), 0);
    expect((await visitor.query(api.appointments.privateView, privateArgs))?.changeVersion).toBe(1);
    expect(await websiteBookings()).toBe(1);
    const availability = { ...context, serviceId, date: '2030-01-07', currentMinute: now.getTime() };
    expect(await visitor.query(api.appointments.availability, availability)).toContain(originalStart);
    expect(await visitor.query(api.appointments.availability, availability)).toContain(instant('2030-01-07', '14:40'));
    // The moved booking releases at its saved buffer end, although new service bookings now last 80 minutes.
    const destination = instant('2030-01-07', '12:00');
    const race = await Promise.allSettled([
      move(visitor, destination, 1),
      another.action(api.appointmentLinks.book, { ...context, serviceId, startsAt: destination, visitorName: 'Concurrent new booking', phone: '9876543210' }),
    ]);
    expect(race.filter(result => result.status === 'fulfilled').length).toBe(1);
    expect(race.filter(result => result.status === 'rejected').length).toBe(1);
    const current = await visitor.query(api.appointments.privateView, privateArgs);
    expect(current?.startsAt).toBe(race[0].status === 'fulfilled' ? destination : instant('2030-01-07', '14:00'));
    // A known occupied destination must leave every original field and interval untouched.
    const occupied = instant('2030-01-07', '15:00');
    await another.action(api.appointmentLinks.book, { ...context, serviceId, startsAt: occupied, visitorName: 'Destination occupied', phone: '9876543210' });
    await expect(move(visitor, occupied, current!.changeVersion)).rejects.toThrow(/no longer available/);
    expect(await visitor.query(api.appointments.privateView, privateArgs)).toEqual(current);
    expect(await visitor.query(api.appointments.availability, availability)).not.toContain(current!.startsAt);
    // Two sessions changing the same record cannot both apply stale decisions.
    const sameRecordRace = await Promise.allSettled([
      move(visitor, instant('2030-01-08', '10:00'), current!.changeVersion),
      move(another, instant('2030-01-08', '12:00'), current!.changeVersion),
    ]);
    expect(sameRecordRace.filter(result => result.status === 'fulfilled').length).toBe(1);
    const final = await visitor.query(api.appointments.privateView, privateArgs);
    expect(final?.changeVersion).toBe(current!.changeVersion + 1);
    await expect(move(visitor, instant('2030-01-07', '14:00'), 0)).rejects.toThrow(/changed in another session/);
    expect(await visitor.query(api.appointments.privateView, privateArgs)).toEqual(final);
    // The destination may overlap this record's former interval: only other commitments compete.
    const overlappingStart = final!.startsAt + 10 * 60_000;
    await move(visitor, overlappingStart, final!.changeVersion);
    expect(await visitor.query(api.appointments.privateView, privateArgs)).toMatchObject({ startsAt: overlappingStart, changeVersion: final!.changeVersion + 1, durationMinutes: 30, pricePaise: 45000 });
  } finally { await visitorContext.close(); }
});

test('private change authority stays scoped through revocation, reissue, owner exceptions and prospective cutoff or calendar edits', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const a = await prepare(page, 'appointment-change-scope-a.localhost');
  await configured(a, { capacity: 1, minimumNoticeMinutes: 0 });
  const serviceId = await publishedService(a, 'Scoped booked service', 30, 10);
  const bContext = await browser.newContext();
  const outsiderContext = await browser.newContext();
  const privateContext = await browser.newContext();
  let restore: (() => Promise<void>) | undefined;
  try {
    const b = await prepare(await bContext.newPage(), 'appointment-change-scope-b.localhost', { role: 'b' });
    const outsiderPage = await outsiderContext.newPage();
    await signIn(outsiderPage, 'outsider');
    const outsider = await directClient(outsiderPage);
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const context = { businessId: a.businessId, hostname: 'appointment-change-scope-a.localhost' };
    const book = (startsAt: number, visitorName: string) => anonymous.action(api.appointmentLinks.book, { ...context, serviceId, startsAt, visitorName, phone: '9876543210' });
    const access = await book(instant('2030-01-07', '10:00'), 'Scoped change visitor');
    const other = await book(instant('2030-01-07', '12:00'), 'Other private visitor');
    const privateArgs = { businessId: a.businessId, ...access };
    const dateArgs = { date: '2030-01-08', currentMinute: now.getTime() };
    const destination = instant('2030-01-08', '10:00');
    const snapshot = await anonymous.query(api.appointments.privateView, privateArgs);
    for (const invalid of [
      { ...privateArgs, token: '0'.repeat(64) },
      { ...privateArgs, appointmentId: other.appointmentId },
      { ...privateArgs, businessId: b.businessId },
      { ...privateArgs, businessId: 'invalid', appointmentId: 'invalid' },
    ]) {
      expect(await anonymous.query(api.appointmentChanges.privateAvailability, { ...invalid, ...dateArgs })).toBeNull();
      await expect(anonymous.mutation(api.appointmentChanges.cancel, { ...invalid, expectedVersion: 0 })).rejects.toThrow(/link unavailable/);
      await expect(anonymous.mutation(api.appointmentChanges.reschedule, { ...invalid, expectedVersion: 0, startsAt: destination })).rejects.toThrow(/link unavailable/);
    }
    for (const client of [anonymous, outsider, b.client]) {
      const ownerArgs = { businessId: a.businessId, appointmentId: access.appointmentId, expectedVersion: 0 };
      await expect(client.mutation(api.appointmentChanges.ownerCancel, ownerArgs)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointmentChanges.ownerReschedule, { ...ownerArgs, startsAt: destination })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.appointmentChanges.ownerAvailability, { businessId: a.businessId, appointmentId: access.appointmentId, ...dateArgs })).rejects.toThrow(/Sign in again|unavailable to your account/);
    }
    const foreign = { businessId: b.businessId, appointmentId: access.appointmentId, expectedVersion: 0 };
    await expect(b.client.mutation(api.appointmentChanges.ownerCancel, foreign)).rejects.toThrow(/Appointment unavailable in this business/);
    await expect(b.client.mutation(api.appointmentChanges.ownerReschedule, { ...foreign, startsAt: destination })).rejects.toThrow(/Appointment unavailable in this business/);
    await expect(b.client.query(api.appointmentChanges.ownerAvailability, { businessId: b.businessId, appointmentId: access.appointmentId, ...dateArgs })).rejects.toThrow(/Appointment unavailable in this business/);
    expect(await anonymous.query(api.appointments.privateView, privateArgs)).toEqual(snapshot);
    await a.client.mutation(api.appointments.revokeLink, { businessId: a.businessId, appointmentId: access.appointmentId });
    await expect(anonymous.mutation(api.appointmentChanges.cancel, { ...privateArgs, expectedVersion: 0 })).rejects.toThrow(/link unavailable/);
    await expect(anonymous.mutation(api.appointmentChanges.reschedule, { ...privateArgs, expectedVersion: 0, startsAt: destination })).rejects.toThrow(/link unavailable/);
    const replacement = await a.client.action(api.appointmentLinks.reissue, { businessId: a.businessId, appointmentId: access.appointmentId });
    const active = { businessId: a.businessId, ...replacement };
    expect(await anonymous.query(api.appointmentChanges.privateAvailability, { ...privateArgs, ...dateArgs })).toBeNull();
    await expect(anonymous.mutation(api.appointmentChanges.cancel, { ...active, expectedVersion: 0 })).rejects.toThrow(/cutoff has passed/);
    const forgedPreview = await anonymous.query(api.appointmentChanges.privateAvailability, { ...active, ...dateArgs, currentMinute: now.getTime() - 60_000 });
    expect(forgedPreview?.starts).toContain(destination);
    await expect(anonymous.mutation(api.appointmentChanges.reschedule, { ...active, expectedVersion: 0, startsAt: destination })).rejects.toThrow(/cutoff has passed/);
    const privatePage = await privateContext.newPage();
    await privatePage.clock.setFixedTime(now);
    await openPrivate(privatePage, `http://localhost:3000/appointment#${new URLSearchParams(active)}`);
    await visible(privatePage.getByText('The visitor change cutoff has passed. Contact the business to cancel or reschedule.', { exact: true }));
    // The real owner UI can move after cutoff, without granting that authority to the bearer.
    await page.clock.setFixedTime(now);
    const record = page.getByRole('article', { name: 'Appointment for Scoped change visitor', exact: true });
    await record.getByRole('button', { name: 'Choose owner reschedule time', exact: true }).click();
    await record.getByLabel('New appointment date').fill('2030-01-08');
    await record.getByRole('button', { name: '10:00', exact: true }).click();
    await record.getByRole('button', { name: 'Reschedule appointment as owner', exact: true }).click();
    await visible(record.getByText('8 Jan 2030, 10:00 GMT+5:30', { exact: true }));
    await visible(privatePage.getByText('8 Jan 2030, 10:00 GMT+5:30', { exact: true }));
    const moved = await anonymous.query(api.appointments.privateView, active);
    await page.clock.setFixedTime(new Date());
    await expect(anonymous.mutation(api.appointmentChanges.cancel, { ...active, expectedVersion: 0 })).rejects.toThrow(/changed in another session/);
    a.client = await directClient(page);
    await configured(a, { capacity: 1, minimumNoticeMinutes: 0, changeCutoffMinutes: 1500 });
    await visible(privatePage.getByText('The visitor change cutoff has passed. Contact the business to cancel or reschedule.', { exact: true }));
    await expect(anonymous.mutation(api.appointmentChanges.reschedule, { ...active, expectedVersion: 1, startsAt: instant('2030-01-09', '10:00') })).rejects.toThrow(/cutoff has passed/);
    await configured(a, { capacity: 1, minimumNoticeMinutes: 0, changeCutoffMinutes: 0 });
    await visible(privatePage.getByRole('button', { name: 'Cancel appointment', exact: true }));
    // Tightening hours or notice never rewrites the original when a move fails.
    for (const overrides of [
      { minimumNoticeMinutes: 43200 },
      { horizonDays: 1 },
      { hours: Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 600 })) },
    ]) {
      await configured(a, { capacity: 1, changeCutoffMinutes: 0, ...overrides });
      await expect(anonymous.mutation(api.appointmentChanges.reschedule, { ...active, expectedVersion: 1, startsAt: instant('2030-01-09', '16:00') })).rejects.toThrow(/hours, notice or horizon/);
      expect((await anonymous.query(api.appointments.privateView, active))?.startsAt).toBe(moved?.startsAt);
    }
    await configured(a, { capacity: 1, minimumNoticeMinutes: 0, changeCutoffMinutes: 0 });
    for (const cutoff of [-1, 43201, 0.5]) await expect(configured(a, { changeCutoffMinutes: cutoff })).rejects.toThrow(/cutoff/);
    await a.client.mutation(api.appointments.publishService, { businessId: a.businessId, serviceId, publish: false });
    expect(await anonymous.query(api.appointmentChanges.privateAvailability, { ...active, ...dateArgs })).toBeNull();
    await expect(anonymous.mutation(api.appointmentChanges.reschedule, { ...active, expectedVersion: 1, startsAt: instant('2030-01-09', '10:00') })).rejects.toThrow(/unavailable for rescheduling/);
    a.client = await directClient(page);
    await ownerAccess(a.identity, false); restore = () => ownerAccess(a.identity, true);
    await expect(a.client.mutation(api.appointmentChanges.ownerCancel, { businessId: a.businessId, appointmentId: access.appointmentId, expectedVersion: 1 })).rejects.toThrow(/unavailable to your account/);
    await expect(a.client.mutation(api.appointmentChanges.ownerReschedule, { businessId: a.businessId, appointmentId: access.appointmentId, expectedVersion: 1, startsAt: destination })).rejects.toThrow(/unavailable to your account/);
    // Cancellation remains available when the original service was withdrawn and owner membership changed.
    await anonymous.mutation(api.appointmentChanges.cancel, { ...active, expectedVersion: 1 });
    await visible(privatePage.getByRole('heading', { name: 'Appointment cancelled', exact: true }));
    await expect(anonymous.mutation(api.appointmentChanges.reschedule, { ...active, expectedVersion: 2, startsAt: destination })).rejects.toThrow(/cancelled/);
    expect((await anonymous.query(api.appointments.privateView, { businessId: a.businessId, ...other }))?.status).toBe('confirmed');
  } finally {
    if (restore) await restore();
    await bContext.close(); await outsiderContext.close(); await privateContext.close();
  }
});

test('staff private changes retain the booked person and name, compete atomically and release only that person at cancellation', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'appointment-staff-changes.localhost');
  await configured(owner, { model: 'staff', capacity: 1 });
  const serviceId = await publishedService(owner, 'Booked massage', 30, 10, 45000);
  const hours = Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 1020 }));
  const staff = (name: string) => owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, name, active: true, serviceIds: [serviceId], hours });
  const asha = await staff('Booked Asha'); const bela = await staff('Bela');
  const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const another = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = { businessId: owner.businessId, hostname: 'appointment-staff-changes.localhost' };
  const book = (client: ConvexHttpClient, time: string, staffId: Id<'appointmentStaff'>, name: string) => client.action(api.appointmentLinks.book, { ...context, serviceId, staffId, startsAt: instant('2030-01-07', time), visitorName: name, phone: '9876543210' });
  const boundary = await book(visitor, '10:00', asha, 'Staff cutoff visitor');
  await expect(visitor.mutation(api.appointmentChanges.cancel, { businessId: owner.businessId, ...boundary, expectedVersion: 0 })).rejects.toThrow(/cutoff has passed/);
  await expect(visitor.mutation(api.appointmentChanges.reschedule, { businessId: owner.businessId, ...boundary, expectedVersion: 0, startsAt: instant('2030-01-07', '12:00') })).rejects.toThrow(/cutoff has passed/);
  await owner.client.mutation(api.appointmentChanges.ownerReschedule, { businessId: owner.businessId, appointmentId: boundary.appointmentId, expectedVersion: 0, startsAt: instant('2030-01-07', '10:10') });
  expect(await visitor.query(api.appointments.privateView, { businessId: owner.businessId, ...boundary })).toMatchObject({ staffId: asha, staffName: 'Booked Asha', startsAt: instant('2030-01-07', '10:10'), changeVersion: 1 });
  await owner.client.mutation(api.appointmentChanges.ownerCancel, { businessId: owner.businessId, appointmentId: boundary.appointmentId, expectedVersion: 1 });
  const access = await book(visitor, '11:00', asha, 'Same-person visitor');
  await book(visitor, '14:00', asha, 'Original person busy');
  const privateArgs = { businessId: owner.businessId, ...access };
  await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, staffId: asha, name: 'Renamed Asha', active: true, serviceIds: [serviceId], hours });
  await owner.client.mutation(api.appointments.saveService, { businessId: owner.businessId, serviceId, details: { name: 'Future massage', description: 'Future terms', durationMinutes: 60, afterBufferMinutes: 20, pricePaise: 90000 } });
  await owner.client.mutation(api.appointments.publishService, { businessId: owner.businessId, serviceId, publish: true });
  const availability = { ...context, serviceId, date: '2030-01-07', currentMinute: now.getTime() };
  expect(await visitor.query(api.appointments.availability, { ...availability, staffId: bela })).toContain(instant('2030-01-07', '14:00'));
  const privateSlots = await visitor.query(api.appointmentChanges.privateAvailability, { ...privateArgs, date: '2030-01-07', currentMinute: now.getTime() });
  expect(privateSlots?.starts).not.toContain(instant('2030-01-07', '14:00'));
  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const privatePage = await visitors.newPage(); await privatePage.clock.setFixedTime(now);
    await openPrivate(privatePage, `http://localhost:3000/appointment#${new URLSearchParams(privateArgs)}`);
    await visible(privatePage.getByText('Booked Asha', { exact: true }));
    const controls = privatePage.getByRole('region', { name: 'Manage appointment', exact: true });
    await count(controls.getByRole('button', { name: '14:00', exact: true }), 0);
    await controls.getByRole('button', { name: '12:00', exact: true }).click();
    await controls.getByRole('button', { name: 'Reschedule appointment', exact: true }).click();
    await visible(privatePage.getByText('7 Jan 2030, 12:00 GMT+5:30', { exact: true }));
    const moved = await visitor.query(api.appointments.privateView, privateArgs);
    expect(moved).toMatchObject({ staffId: asha, staffName: 'Booked Asha', schedulingModel: 'staff', serviceName: 'Booked massage', durationMinutes: 30, pricePaise: 45000, changeVersion: 1 });
    const race = await Promise.allSettled([
      visitor.mutation(api.appointmentChanges.reschedule, { ...privateArgs, startsAt: instant('2030-01-07', '15:00'), expectedVersion: 1 }),
      book(another, '15:00', asha, 'Racing selected-person booking'),
    ]);
    expect(race.filter(result => result.status === 'fulfilled').length).toBe(1);
    const current = await visitor.query(api.appointments.privateView, privateArgs);
    expect(current?.startsAt).toBe(instant('2030-01-07', race[0].status === 'fulfilled' ? '15:00' : '12:00'));
    await expect(visitor.mutation(api.appointmentChanges.reschedule, { ...privateArgs, startsAt: instant('2030-01-07', '14:00'), expectedVersion: current!.changeVersion })).rejects.toThrow(/no longer available/);
    await expect(owner.client.mutation(api.appointmentChanges.ownerReschedule, { businessId: owner.businessId, appointmentId: access.appointmentId, startsAt: instant('2030-01-07', '14:00'), expectedVersion: current!.changeVersion })).rejects.toThrow(/no longer available/);
    expect(await visitor.query(api.appointments.privateView, privateArgs)).toEqual(current);
    for (const input of [{ active: true, serviceIds: [] }, { active: false, serviceIds: [serviceId] }]) {
      await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, staffId: asha, name: 'Renamed Asha', hours, ...input });
      const unchanged = await visitor.query(api.appointments.privateView, privateArgs);
      await expect(visitor.mutation(api.appointmentChanges.reschedule, { ...privateArgs, startsAt: instant('2030-01-08', '10:00'), expectedVersion: current!.changeVersion })).rejects.toThrow(/hours, notice or horizon/);
      expect(await visitor.query(api.appointments.privateView, privateArgs)).toEqual(unchanged);
    }
    await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, staffId: asha, name: 'Renamed Asha', hours, active: true, serviceIds: [serviceId] });
    const beforeCancellation = await visitor.query(api.appointments.availability, { ...availability, staffId: asha });
    expect(beforeCancellation).not.toContain(current!.startsAt);
    expect(beforeCancellation).not.toContain(current!.startsAt + 30 * 60_000);
    expect(beforeCancellation).toContain(current!.startsAt + 40 * 60_000);
    // Cancellation frees Asha's old service plus saved buffer; Bela's own booking remains protected.
    const separate = await book(another, current!.startsAt === instant('2030-01-07', '15:00') ? '15:00' : '12:00', bela, 'Bela independent commitment');
    await visitor.mutation(api.appointmentChanges.cancel, { ...privateArgs, expectedVersion: current!.changeVersion });
    await visitor.mutation(api.appointmentChanges.cancel, { ...privateArgs, expectedVersion: current!.changeVersion });
    await visible(privatePage.getByRole('heading', { name: 'Appointment cancelled', exact: true }));
    const starts = await visitor.query(api.appointments.availability, { ...availability, staffId: asha });
    expect(starts).toContain(current!.startsAt);
    expect(starts).toContain(current!.startsAt + 30 * 60_000);
    expect(await visitor.query(api.appointments.availability, { ...availability, staffId: bela })).not.toContain(current!.startsAt);
    expect((await visitor.query(api.appointments.privateView, { businessId: owner.businessId, ...separate }))?.status).toBe('confirmed');
  } finally { await visitors.close(); }
});

test('staff private changes reject historical records after a capacity or staff model switch', async ({ page }) => {
  test.setTimeout(120_000);
  const { setAppointmentClock } = await import('./appointment-clock');
  const owner = await prepare(page, 'appointment-historical-model.localhost');
  await configured(owner, { model: 'capacity', capacity: 1, minimumNoticeMinutes: 0, durationMinutes: 1, afterBufferMinutes: 0, startSpacingMinutes: 5, changeCutoffMinutes: 0 });
  const serviceId = await publishedService(owner, 'Historical one-minute service', 1, 0, 0);
  const hours = Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 1020 }));
  const person = await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, name: 'Historical Asha', active: true, serviceIds: [serviceId], hours });
  const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const context = { businessId: owner.businessId, hostname: 'appointment-historical-model.localhost' };
  try {
    const capacity = await visitor.action(api.appointmentLinks.book, { ...context, serviceId, startsAt: instant('2030-01-07', '09:00'), visitorName: 'Historical capacity visitor', phone: '9876543210' });
    const capacityArgs = { businessId: owner.businessId, ...capacity };
    const capacitySnapshot = await visitor.query(api.appointments.privateView, capacityArgs);
    await setAppointmentClock('2030-01-07T03:35:00Z'); // 09:05: the original protection ended at 09:01.
    await configured(owner, { model: 'staff', minimumNoticeMinutes: 0, startSpacingMinutes: 5, changeCutoffMinutes: 0 });
    const destination = instant('2030-01-08', '10:00');
    const ownerArgs = { businessId: owner.businessId, appointmentId: capacity.appointmentId, expectedVersion: 0, startsAt: destination };
    await expect(owner.client.mutation(api.appointmentChanges.ownerReschedule, ownerArgs)).rejects.toThrow(/scheduling model/);
    expect(await visitor.query(api.appointments.privateView, capacityArgs)).toEqual(capacitySnapshot);
    expect(await owner.client.query(api.appointmentChanges.ownerAvailability, { businessId: owner.businessId, appointmentId: capacity.appointmentId, date: '2030-01-08', currentMinute: Date.parse('2030-01-07T03:35:00Z') })).toBeNull();
    const staff = await visitor.action(api.appointmentLinks.book, { ...context, serviceId, staffId: person, startsAt: instant('2030-01-07', '09:05'), visitorName: 'Historical staff visitor', phone: '9876543210' });
    const staffArgs = { businessId: owner.businessId, ...staff };
    const staffSnapshot = await visitor.query(api.appointments.privateView, staffArgs);
    expect(staffSnapshot).toMatchObject({ staffId: person, staffName: 'Historical Asha', schedulingModel: 'staff' });
    await setAppointmentClock('2030-01-07T03:40:00Z'); // 09:10: staff protection ended at 09:06.
    await configured(owner, { model: 'capacity', minimumNoticeMinutes: 0, startSpacingMinutes: 5, changeCutoffMinutes: 0 });
    await expect(owner.client.mutation(api.appointmentChanges.ownerReschedule, { ...ownerArgs, appointmentId: staff.appointmentId })).rejects.toThrow(/scheduling model/);
    expect(await visitor.query(api.appointments.privateView, staffArgs)).toEqual(staffSnapshot);
    expect(await owner.client.query(api.appointmentChanges.ownerAvailability, { businessId: owner.businessId, appointmentId: staff.appointmentId, date: '2030-01-08', currentMinute: Date.parse('2030-01-07T03:40:00Z') })).toBeNull();
  } finally {
    try {
      const records = await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } });
      for (const record of records.page) if (record.status === 'confirmed') await owner.client.mutation(api.appointmentChanges.ownerCancel, { businessId: owner.businessId, appointmentId: record.appointmentId, expectedVersion: record.changeVersion });
    } finally { await setAppointmentClock(now.toISOString()); }
  }
});

test('private and owner moves share manual commitments and business blocks in capacity and staff calendars', async ({ browser }) => {
  test.setTimeout(180_000);
  const ownerContexts: BrowserContext[] = [];
  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    for (const model of ['capacity', 'staff'] as const) {
      const ownerContext = await browser.newContext(); ownerContexts.push(ownerContext);
      const ownerPage = await ownerContext.newPage();
      const owner = await prepare(ownerPage, `appointment-blocked-moves-${model}.localhost`);
      await configured(owner, { model, capacity: 1 });
      const serviceId = await publishedService(owner, `${model} preserved service`, 30, 10, 45000);
      const hours = Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 1020 }));
      const staffId = model === 'staff' ? await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, name: 'Original move person', active: true, serviceIds: [serviceId], hours }) : undefined;
      const otherStaff = model === 'staff' ? await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, name: 'Other free person', active: true, serviceIds: [serviceId], hours }) : undefined;
      const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
      const context = { businessId: owner.businessId, hostname: `appointment-blocked-moves-${model}.localhost` };
      const access = await visitor.action(api.appointmentLinks.book, { ...context, serviceId, staffId, startsAt: instant('2030-01-08', '10:00'), visitorName: `${model} original visitor`, phone: '9876543210' });
      const privateArgs = { businessId: owner.businessId, ...access };
      const original = await visitor.query(api.appointments.privateView, privateArgs);
      await owner.client.mutation(api.appointmentAvailability.addBreak, { businessId: owner.businessId, weekday: 2, open: 720, close: 780 });
      const privateNote = 'Owner-only time-off reason';
      await owner.client.mutation(api.appointmentAvailability.addTimeOff, { businessId: owner.businessId, localStartsAt: '2030-01-08T14:00', localEndsAt: '2030-01-08T15:00', note: privateNote });
      const availability = { ...context, serviceId, staffId, date: '2030-01-08', currentMinute: now.getTime() };
      const privateSlots = await visitor.query(api.appointmentChanges.privateAvailability, { ...privateArgs, date: availability.date, currentMinute: now.getTime() });
      expect(privateSlots?.starts).toContain(instant('2030-01-08', '11:20')); // Buffer ends exactly at the weekly break.
      expect(privateSlots?.starts).not.toContain(instant('2030-01-08', '11:30')); // Only its buffer crosses the break.
      expect(privateSlots?.starts).toContain(instant('2030-01-08', '13:00'));
      expect(privateSlots?.starts).not.toContain(instant('2030-01-08', '13:30')); // Buffer crosses time off.
      expect(privateSlots?.starts).not.toContain(instant('2030-01-08', '14:00'));
      expect(privateSlots?.starts).toContain(instant('2030-01-08', '15:00'));
      expect(JSON.stringify(privateSlots).includes(privateNote)).toBe(false);
      await expect(visitor.mutation(api.appointmentChanges.reschedule, { ...privateArgs, startsAt: instant('2030-01-08', '11:30'), expectedVersion: 0 })).rejects.toThrow(/no longer available/);
      await expect(owner.client.mutation(api.appointmentChanges.ownerReschedule, { businessId: owner.businessId, appointmentId: access.appointmentId, startsAt: instant('2030-01-08', '14:00'), expectedVersion: 0 })).rejects.toThrow(/no longer available/);
      expect(await visitor.query(api.appointments.privateView, privateArgs)).toEqual(original);
      expect(await visitor.query(api.appointments.availability, availability)).not.toContain(original!.startsAt);
      const coveringOriginal = await owner.client.mutation(api.appointmentAvailability.addTimeOff, { businessId: owner.businessId, localStartsAt: '2030-01-08T10:00', localEndsAt: '2030-01-08T10:40', note: 'Prospective closure over an existing commitment' });
      expect(await visitor.query(api.appointments.privateView, privateArgs)).toEqual(original);
      await owner.client.mutation(api.appointmentAvailability.remove, { businessId: owner.businessId, blockId: coveringOriginal });
      expect(await visitor.query(api.appointments.availability, availability)).not.toContain(original!.startsAt);
      const privatePage = await visitors.newPage(); await privatePage.clock.setFixedTime(now);
      await openPrivate(privatePage, `http://localhost:3000/appointment#${new URLSearchParams(privateArgs)}`);
      const controls = privatePage.getByRole('region', { name: 'Manage appointment', exact: true });
      await visible(controls.getByRole('button', { name: '11:20', exact: true }));
      await count(controls.getByRole('button', { name: '11:30', exact: true }), 0);
      expect((await privatePage.locator('body').innerText()).includes(privateNote)).toBe(false);
      owner.client = await directClient(ownerPage);
      const walkIn = await owner.client.mutation(api.appointmentManual.book, { businessId: owner.businessId, serviceId, staffId, source: 'walk-in', localStartsAt: '2030-01-08T15:00' });
      await expect(visitor.mutation(api.appointmentChanges.reschedule, { ...privateArgs, startsAt: instant('2030-01-08', '15:00'), expectedVersion: 0 })).rejects.toThrow(/no longer available/);
      expect(await visitor.query(api.appointments.privateView, privateArgs)).toEqual(original);
      if (otherStaff) expect(await visitor.query(api.appointments.availability, { ...availability, staffId: otherStaff })).toContain(instant('2030-01-08', '15:00'));
      const race = await Promise.allSettled([
        visitor.mutation(api.appointmentChanges.reschedule, { ...privateArgs, startsAt: instant('2030-01-08', '16:00'), expectedVersion: 0 }),
        owner.client.mutation(api.appointmentManual.book, { businessId: owner.businessId, serviceId, staffId, source: 'phone', localStartsAt: '2030-01-08T16:00', visitorName: 'Manual race visitor', phone: '9876543210' }),
      ]);
      expect(race.filter(result => result.status === 'fulfilled').length).toBe(1);
      const current = await visitor.query(api.appointments.privateView, privateArgs);
      expect(current?.startsAt).toBe(instant('2030-01-08', race[0].status === 'fulfilled' ? '16:00' : '10:00'));
      if (staffId) expect(current).toMatchObject({ staffId, staffName: 'Original move person', schedulingModel: 'staff' });
      // Explicit owner sharing lets an unnamed manual visitor use the same scoped change path.
      const manualAccess = await owner.client.action(api.appointmentLinks.reissue, { businessId: owner.businessId, appointmentId: walkIn });
      const manualArgs = { businessId: owner.businessId, ...manualAccess };
      const manualView = await visitor.query(api.appointments.privateView, manualArgs);
      expect(manualView?.visitorName).toBeUndefined(); expect(manualView?.phone).toBeUndefined();
      await visitor.mutation(api.appointmentChanges.reschedule, { ...manualArgs, expectedVersion: 0, startsAt: instant('2030-01-09', '10:00') });
      const saved = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page.find(record => record.appointmentId === walkIn);
      expect(saved).toMatchObject({ source: 'walk-in', startsAt: instant('2030-01-09', '10:00'), durationMinutes: 30, afterBufferMinutes: 10, pricePaise: 45000, changeVersion: 1 });
      if (staffId) expect(saved).toMatchObject({ staffId, staffName: 'Original move person', schedulingModel: 'staff' });
      await visitor.mutation(api.appointmentChanges.cancel, { ...manualArgs, expectedVersion: 1 });
      expect(await visitor.query(api.appointments.availability, { ...availability, date: '2030-01-09' })).toContain(instant('2030-01-09', '10:00'));
      await privatePage.close();
    }
  } finally { await visitors.close(); for (const ownerContext of ownerContexts) await ownerContext.close(); }
});

test('moves and cancellation refresh active conflicts while retaining original policy and acknowledged interval/resource history', async ({ browser }) => {
  test.setTimeout(180_000);
  const contexts: BrowserContext[] = [];
  try {
    for (const model of ['capacity', 'staff'] as const) {
      const ownerContext = await browser.newContext(); contexts.push(ownerContext);
      const ownerPage = await ownerContext.newPage();
      const owner = await prepare(ownerPage, `appointment-review-changes-${model}.localhost`);
      await configured(owner, { model, capacity: 1 });
      const serviceId = await publishedService(owner, 'Retained review service', 30, 10, 45000);
      const originalHours = Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 1020 }));
      const staffId = model === 'staff' ? await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, name: 'Booked review Asha', active: true, serviceIds: [serviceId], hours: originalHours }) : undefined;
      const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
      const business = { businessId: owner.businessId, hostname: `appointment-review-changes-${model}.localhost` };
      const access = await visitor.action(api.appointmentLinks.book, { ...business, serviceId, staffId, startsAt: instant('2030-01-08', '10:00'), visitorName: `${model} review-move visitor`, phone: '9876543210' });
      const privateArgs = { businessId: owner.businessId, ...access };
      const reference = { businessId: owner.businessId, appointmentId: access.appointmentId };
      const inspect = () => owner.client.query(api.appointmentConflicts.inspect, { ...reference, currentMinute: now.getTime() });
      const history = () => owner.client.query(api.appointmentConflicts.history, { ...reference, paginationOpts: { numItems: 20, cursor: null } });
      const initialPolicy = (await inspect()).bookingPolicy;
      expect(initialPolicy).not.toBeNull();
      await owner.client.mutation(api.appointmentManual.book, { businessId: owner.businessId, serviceId, staffId, source: 'phone', localStartsAt: '2030-01-08T15:00', visitorName: 'Occupied review destination' });
      await owner.client.mutation(api.appointmentAvailability.addTimeOff, { businessId: owner.businessId, localStartsAt: '2030-01-08T10:00', localEndsAt: '2030-01-08T10:40', note: 'Owner-only review context' });
      const reducedHours = Array.from({ length: 7 }, () => ({ closed: false, open: 660, close: 1020 }));
      await configured(owner, { capacity: 1, durationMinutes: 45, afterBufferMinutes: 15, minimumNoticeMinutes: 120, horizonDays: 14, hours: reducedHours });
      if (staffId) await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, staffId, name: 'Live renamed Asha', active: true, serviceIds: [serviceId], hours: originalHours });
      const review = await inspect();
      expect(review.active).toBe(true); expect(review.resourceConflict).toBe(true);
      expect(review.issues.map(issue => issue.kind)).toContain('blocks');
      const firstNote = 'Retain the original interval until an admitted move.';
      await owner.client.mutation(api.appointmentConflicts.acknowledge, { ...reference, reviewKey: review.reviewKey, note: firstNote, keepCommitment: true });
      const firstHistory = await history();
      expect(firstHistory.page).toHaveLength(1);
      expect(firstHistory.page[0].retainedInterval).toMatchObject({ startsAt: instant('2030-01-08', '10:00'), protectedEndsAt: instant('2030-01-08', '10:40'), schedulingModel: model });
      if (staffId) expect(firstHistory.page[0].retainedInterval).toMatchObject({ staffId, staffName: 'Booked review Asha' });
      const privateContext = await browser.newContext({ viewport: { width: 390, height: 844 } }); contexts.push(privateContext);
      const privatePage = await privateContext.newPage(); await privatePage.clock.setFixedTime(now);
      await openPrivate(privatePage, `http://localhost:3000/appointment#${new URLSearchParams(privateArgs)}`);
      const controls = privatePage.getByRole('region', { name: 'Manage appointment', exact: true });
      await controls.getByRole('button', { name: '12:00', exact: true }).click();
      await controls.getByRole('button', { name: 'Reschedule appointment', exact: true }).click();
      await visible(privatePage.getByText('8 Jan 2030, 12:00 GMT+5:30', { exact: true }));
      owner.client = await directClient(ownerPage);
      const afterMove = await inspect();
      expect(afterMove.active).toBe(true); expect(afterMove.resourceConflict).toBe(false); expect(afterMove.issues).toEqual([]);
      expect(afterMove.bookingPolicy).toEqual(initialPolicy);
      expect(afterMove.currentPolicy).toMatchObject({ durationMinutes: 45, afterBufferMinutes: 15, minimumNoticeMinutes: 120, horizonDays: 14, hours: reducedHours });
      expect(afterMove.retainedInterval.startsAt).toBe(instant('2030-01-08', '12:00'));
      expect(afterMove.acknowledged).toBe(false);
      expect(await history()).toEqual(firstHistory);
      const moved = await visitor.query(api.appointments.privateView, privateArgs);
      if (staffId) expect(moved).toMatchObject({ staffId, staffName: 'Booked review Asha' });
      const breakId = await owner.client.mutation(api.appointmentAvailability.addBreak, { businessId: owner.businessId, weekday: 2, open: 750, close: 780 }); // 12:30–13:00: overlaps only the saved buffer.
      const movedReview = await inspect(); expect(movedReview.resourceConflict).toBe(true);
      const secondNote = 'Retain the moved interval until explicit cancellation.';
      await owner.client.mutation(api.appointmentConflicts.acknowledge, { ...reference, reviewKey: movedReview.reviewKey, note: secondNote, keepCommitment: true });
      const beforeFailure = await history();
      expect(beforeFailure.page).toHaveLength(2);
      await expect(visitor.mutation(api.appointmentChanges.reschedule, { ...privateArgs, startsAt: instant('2030-01-08', '15:00'), expectedVersion: 1 })).rejects.toThrow(/no longer available/);
      expect(await visitor.query(api.appointments.privateView, privateArgs)).toEqual(moved);
      expect(await history()).toEqual(beforeFailure);
      expect((await inspect()).acknowledged).toBe(true);
      const record = ownerPage.getByRole('article', { name: `Appointment for ${model} review-move visitor`, exact: true });
      await visible(record.getByText('8 Jan 2030, 12:00 GMT+5:30', { exact: true }));
      await record.getByRole('button', { name: 'Cancel appointment as owner', exact: true }).click();
      await visible(record.getByText('Status: Cancelled', { exact: true }));
      const afterCancel = await inspect();
      expect(afterCancel.active).toBe(false); expect(afterCancel.resourceConflict).toBe(false); expect(afterCancel.issues).toEqual([]);
      expect(afterCancel.bookingPolicy).toEqual(initialPolicy);
      expect(await history()).toEqual(beforeFailure);
      await visible(record.getByText('No active protected commitment to review. Booked details and review history are retained.', { exact: true }));
      await record.getByRole('button', { name: 'Review history', exact: true }).click();
      await visible(record.getByText(firstNote, { exact: true })); await visible(record.getByText(secondNote, { exact: true }));
      await owner.client.mutation(api.appointmentAvailability.remove, { businessId: owner.businessId, blockId: breakId });
      expect(await visitor.query(api.appointments.availability, { ...business, serviceId, staffId, date: '2030-01-08', currentMinute: now.getTime() })).toContain(instant('2030-01-08', '12:00'));
      const retained = (await history()).page.find(row => row.note === firstNote)!;
      expect(retained).toEqual(firstHistory.page[0]);
      await privateContext.close(); await ownerContext.close();
    }
  } finally { for (const context of contexts) await context.close(); }
});
