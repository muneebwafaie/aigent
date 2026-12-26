import { test, expect, type Page } from '@playwright/test';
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
  await expect(page.getByRole('heading', { name: 'Capability review fixture', exact: true })).toBeVisible();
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
  await expect(settings).toBeVisible();
  await settings.getByLabel('Shared concurrent capacity').fill('2');
  await settings.getByLabel('Default duration (minutes)').fill('30');
  await settings.getByLabel('Default after-buffer (minutes)').fill('10');
  await settings.getByRole('button', { name: 'Save appointment settings' }).click();
  await expect(settings.getByText('Appointment settings saved.', { exact: true })).toBeVisible();
  const service = page.getByRole('region', { name: 'New service', exact: true });
  await service.getByLabel('Service name').fill('Cut and wash');
  await service.getByLabel('Price (INR)').fill('450');
  await service.getByRole('button', { name: 'Save service draft' }).click();
  const saved = page.getByRole('region', { name: 'Service: Cut and wash', exact: true });
  await saved.getByRole('button', { name: 'Publish service', exact: true }).click();
  await expect(saved.getByText('Published', { exact: true })).toBeVisible();
  await page.reload();
  await expect(settings.getByLabel('Shared concurrent capacity')).toHaveValue('2');
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await context.newPage();
    await visitor.clock.setFixedTime(now);
    await visitor.goto('http://appointment-first.localhost:3000');
    await visitor.getByRole('button', { name: 'Choose Cut and wash' }).click();
    await expect(visitor.getByText('30 minutes · ₹450.00', { exact: true })).toBeVisible();
    await visitor.getByLabel('Appointment date').fill('2030-01-07');
    await visitor.getByRole('button', { name: '10:00', exact: true }).click();
    await visitor.getByLabel('Your name').fill('Priya');
    await visitor.getByLabel('Phone number').fill('9876543210');
    await expect(visitor.getByLabel('Email')).toHaveCount(0);
    await visitor.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
    await expect(visitor.getByRole('heading', { name: 'Appointment confirmed', exact: true })).toBeVisible();
    const link = visitor.getByRole('link', { name: 'Save your private appointment link' });
    const href = await link.getAttribute('href');
    expect(Boolean(href?.includes('/appointment#'))).toBe(true);
    await openPrivate(visitor, new URL(href!, visitor.url()).href);
    await expect(visitor.getByText('Cut and wash', { exact: true })).toBeVisible();
    await expect(visitor.getByText('Priya', { exact: true })).toBeVisible();
    await reloadPrivate(visitor);
    await expect(visitor.getByText('30 minutes · ₹450.00', { exact: true })).toBeVisible();
    await expect(visitor.getByText('9876543210', { exact: true })).toBeVisible();
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goto(`/dashboard/${businessId}`);
    await expect(page.getByRole('region', { name: 'Confirmed appointments' }).getByText('Priya', { exact: true })).toBeVisible();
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
  await expect(book(visitor, long, '2030-01-07', '10:10', 'Would overfill later')).rejects.toThrow(/no longer available/);

  const browserContext = await browser.newContext({ timezoneId: 'UTC' });
  try {
    const storefront = await browserContext.newPage();
    await storefront.clock.setFixedTime(now);
    await storefront.goto('http://appointment-capacity.localhost:3000');
    await storefront.getByRole('button', { name: 'Choose Long combined service' }).click();
    await storefront.getByLabel('Appointment date').fill('2030-01-07');
    await expect(storefront.getByRole('button', { name: '11:20', exact: true })).toBeVisible();
    await expect(storefront.getByRole('button', { name: '10:10', exact: true })).toHaveCount(0);
    await expect(storefront.getByText('All dates and times use Asia/Kolkata.', { exact: true })).toBeVisible();
  } finally { await browserContext.close(); }

  await book(visitor, long, '2030-01-08', '10:00', 'One unit already occupied');
  const race = await Promise.allSettled([
    book(visitor, short, '2030-01-08', '10:10', 'Race visitor one'),
    book(another, short, '2030-01-08', '10:30', 'Race visitor two'),
  ]);
  expect(race.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(race.filter(result => result.status === 'rejected')).toHaveLength(1);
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
  await expect(book(visitor, short, '2030-01-09', '10:30', 'Inside protected buffer')).rejects.toThrow(/no longer available/);
  await book(visitor, short, '2030-01-09', '10:40', 'Exactly at protected end');

  await configured(owner, { capacity: 2 });
  await book(visitor, short, '2030-01-10', '10:00', 'Adjacent first');
  await book(visitor, short, '2030-01-10', '10:40', 'Adjacent second');
  await book(visitor, long, '2030-01-10', '10:10', 'Spans both with capacity');
  await page.reload();
  const records = page.getByRole('region', { name: 'Confirmed appointments', exact: true });
  await expect(records.getByText('Exactly at protected end', { exact: true })).toBeVisible();
  await expect(records.getByText('Spans both with capacity', { exact: true })).toBeVisible();
  await expect(records.getByText('Would overfill later', { exact: true })).toHaveCount(0);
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
    await expect(privatePage.getByText('Original service', { exact: true })).toBeVisible();
    await expect(privatePage.getByText('+919876543210', { exact: true })).toBeVisible();

    const editor = page.getByRole('region', { name: 'Service: Original service', exact: true });
    await editor.getByLabel('Service name').fill('Future premium service');
    await editor.getByLabel('Service description').fill('Future premium description');
    await editor.getByLabel('Price (INR)').fill('900');
    await editor.getByLabel('Duration override (minutes)').fill('60');
    await editor.getByLabel('After-buffer override (minutes)').fill('20');
    await editor.getByRole('button', { name: 'Save service draft', exact: true }).click();
    const changed = page.getByRole('region', { name: 'Service: Future premium service', exact: true });
    await expect(changed.getByText('Service draft saved. Publish it to update the website.', { exact: true })).toBeVisible();
    const catalogArgs = { ...context, paginationOpts: { numItems: 20, cursor: null } };
    expect((await visitor.query(api.appointments.catalog, catalogArgs)).page).toEqual([
      { serviceId, name: 'Original service', description: 'Original service details', durationMinutes: 30, pricePaise: 45000, timeZone: 'Asia/Kolkata' },
    ]);
    await changed.getByRole('button', { name: 'Publish service', exact: true }).click();
    await expect(changed.getByText('Service published.', { exact: true })).toBeVisible();
    expect((await visitor.query(api.appointments.catalog, catalogArgs)).page[0]).toMatchObject({ name: 'Future premium service', durationMinutes: 60, pricePaise: 90000 });
    await configured(owner, { capacity: 1, timeZone: 'America/New_York', durationMinutes: 45, afterBufferMinutes: 0,
      hours: Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 570 })) });
    await reloadPrivate(privatePage);
    await expect(privatePage.getByText('Original service', { exact: true })).toBeVisible();
    await expect(privatePage.getByText('30 minutes · ₹450.00', { exact: true })).toBeVisible();
    await expect(privatePage.getByText('Asia/Kolkata', { exact: true })).toBeVisible();
    const persisted = await visitor.query(api.appointments.privateView, privateArgs);
    expect(persisted).toMatchObject({ businessName: 'Shared capacity salon', startsAt: Date.parse('2030-01-07T04:30:00Z'), serviceEndsAt: Date.parse('2030-01-07T05:00:00Z'), durationMinutes: 30, pricePaise: 45000, timeZone: 'Asia/Kolkata', serviceDescription: 'Original service details' });
    await configured(owner, { capacity: 1, durationMinutes: 10, afterBufferMinutes: 0 });
    const availabilityArgs = { ...context, serviceId, date: '2030-01-07', currentMinute: now.getTime() };
    const starts = await visitor.query(api.appointments.availability, availabilityArgs);
    expect(starts).not.toContain(instant('2030-01-07', '10:30'));
    expect(starts).toContain(instant('2030-01-07', '10:40'));
    const record = page.getByRole('article', { name: 'Appointment for Snapshot visitor', exact: true });
    await expect(record.getByText('Original service', { exact: true })).toBeVisible();
    await record.getByRole('button', { name: 'Revoke private link', exact: true }).click();
    await expect(privatePage.getByRole('heading', { name: 'Appointment link unavailable' })).toBeVisible();
    await expect(privatePage.getByText('Snapshot visitor', { exact: true })).toHaveCount(0);
    expect(await visitor.query(api.appointments.privateView, privateArgs)).toBeNull();
    expect(await visitor.query(api.appointments.availability, availabilityArgs)).not.toContain(instant('2030-01-07', '10:30'));
    await record.getByRole('button', { name: 'Reissue private link', exact: true }).click();
    const replacement = record.getByRole('link', { name: 'Replacement private appointment link', exact: true });
    await expect(replacement).toBeVisible();
    const replacementHref = await replacement.getAttribute('href');
    const replacementUrl = new URL(replacementHref!, 'http://localhost:3000');
    const replacementToken = new URLSearchParams(replacementUrl.hash.slice(1)).get('token')!;
    expect(replacementToken !== access.token).toBe(true);
    expect(await visitor.query(api.appointments.privateView, privateArgs)).toBeNull();
    await openPrivate(privatePage, replacementUrl.href);
    await expect(privatePage.getByText('Snapshot visitor', { exact: true })).toBeVisible();
    await owner.client.mutation(api.capabilities.save, { businessId: owner.businessId, capabilities: { commerce: false, appointments: false, forms: false }, skip: true });
    await owner.client.mutation(api.sites.publish, { businessId: owner.businessId });
    await owner.client.mutation(api.sites.saveHostname, { businessId: owner.businessId, hostname: 'appointment-moved.localhost' });
    await page.reload();
    await expect(page.getByRole('region', { name: 'Confirmed appointments', exact: true }).getByText('Snapshot visitor', { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Appointment settings', exact: true })).toHaveCount(0);
    expect((await visitor.query(api.appointments.catalog, { ...catalogArgs, hostname: 'appointment-moved.localhost' })).page).toEqual([]);
    await expect(visitor.action(api.appointmentLinks.book, { ...context, hostname: 'appointment-moved.localhost', serviceId, startsAt: instant('2030-01-08', '10:00'), visitorName: 'Disabled booking', phone: '9876543210' })).rejects.toThrow(/not available for online booking/);
    await reloadPrivate(privatePage);
    await expect(privatePage.getByText('Original service', { exact: true })).toBeVisible();
    await expect(privatePage.getByText('30 minutes · ₹450.00', { exact: true })).toBeVisible();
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
    await expect(outsiderPage.getByRole('heading', { name: 'No workspace connected', exact: true })).toBeVisible();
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
    await expect(anonymous.action(api.appointmentLinks.book, { ...bContext, ...bookingInput, serviceId: serviceB })).rejects.toThrow(/not available for online booking/);
    await b.client.mutation(api.sites.publish, { businessId: b.businessId });
    expect((await anonymous.query(api.appointments.catalog, { ...bContext, paginationOpts })).page.map(service => service.name)).toEqual(['Scope B service']);
    expect((await anonymous.query(api.appointments.catalog, { ...aContext, businessId: b.businessId, paginationOpts })).page).toEqual([]);
    expect((await anonymous.query(api.appointments.catalog, { ...aContext, paginationOpts })).page.map(service => service.name)).toEqual(['Scope A service']);
    expect(await anonymous.query(api.appointments.availability, { ...aContext, serviceId: draft, date: '2030-01-07', currentMinute: now.getTime() })).toEqual([]);
    await expect(anonymous.action(api.appointmentLinks.book, { ...aContext, ...bookingInput, serviceId: draft })).rejects.toThrow(/not available for online booking/);
    await expect(anonymous.action(api.appointmentLinks.book, { ...aContext, ...bookingInput, serviceId: serviceB })).rejects.toThrow(/not available for online booking/);
    await expect(anonymous.action(api.appointmentLinks.book, { ...aContext, ...bookingInput, hostname: 'appointment-scope-b.localhost' })).rejects.toThrow(/not available for online booking/);
    const access = await anonymous.action(api.appointmentLinks.book, { ...aContext, ...bookingInput });
    const details = { name: 'Unauthorized service', description: '', pricePaise: 0, durationMinutes: 30, afterBufferMinutes: 0 };
    const settings = { timeZone: 'Asia/Kolkata', capacity: 1, durationMinutes: 30, afterBufferMinutes: 0, startSpacingMinutes: 10, minimumNoticeMinutes: 60, horizonDays: 7,
      hours: Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 1020 })) };
    async function denied(client: ConvexHttpClient, businessId: Id<'businesses'>, serviceId: Id<'appointmentServices'>) {
      await expect(client.query(api.appointments.getSettings, { businessId })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.appointments.ownerServices, { businessId, paginationOpts })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.appointments.ownerList, { businessId, paginationOpts })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointments.saveSettings, { businessId, ...settings })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointments.saveService, { businessId, details })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointments.publishService, { businessId, serviceId, publish: false })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointments.revokeLink, { businessId, appointmentId: access.appointmentId })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.action(api.appointmentLinks.reissue, { businessId, appointmentId: access.appointmentId })).rejects.toThrow(/Sign in again|unavailable to your account/);
    }
    await denied(a.client, b.businessId, serviceB);
    await denied(b.client, a.businessId, serviceA);
    await denied(anonymous, a.businessId, serviceA);
    await denied(outsider, a.businessId, serviceA);
    for (const [owner, foreignService] of [[a, serviceB], [b, serviceA]] as const) {
      await expect(owner.client.mutation(api.appointments.saveService, { businessId: owner.businessId, serviceId: foreignService, details })).rejects.toThrow(/Service unavailable in this business/);
      await expect(owner.client.mutation(api.appointments.publishService, { businessId: owner.businessId, serviceId: foreignService, publish: true })).rejects.toThrow(/Service unavailable in this business/);
    }
    await expect(b.client.mutation(api.appointments.revokeLink, { businessId: b.businessId, appointmentId: access.appointmentId })).rejects.toThrow(/Appointment unavailable in this business/);
    await expect(b.client.action(api.appointmentLinks.reissue, { businessId: b.businessId, appointmentId: access.appointmentId })).rejects.toThrow(/Appointment unavailable in this business/);
    await a.client.mutation(api.appointments.publishService, { businessId: a.businessId, serviceId: serviceA, publish: false });
    expect((await anonymous.query(api.appointments.catalog, { ...aContext, paginationOpts })).page).toEqual([]);
    await expect(anonymous.action(api.appointmentLinks.book, { ...aContext, ...bookingInput, startsAt: instant('2030-01-07', '12:00') })).rejects.toThrow(/not available for online booking/);
    expect(await anonymous.query(api.appointments.privateView, { businessId: a.businessId, ...access })).toMatchObject({ visitorName: 'Scoped visitor', serviceName: 'Scope A service' });
    await a.client.mutation(api.appointments.publishService, { businessId: a.businessId, serviceId: serviceA, publish: true });
    await ownerAccess(a.identity, false); restore = () => ownerAccess(a.identity, true);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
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
  await expect(book(Date.parse('2030-01-07T04:20:00Z'), 'Too little notice')).rejects.toThrow(/hours, notice or horizon/);
  await book(Date.parse('2030-01-07T04:30:00Z'), 'Exact notice boundary');
  await expect(book(Date.parse('2030-01-07T11:20:00Z'), 'Buffer beyond closing')).rejects.toThrow(/hours, notice or horizon/);
  const lastDay = await visitor.query(api.appointments.availability, { ...availability, date: '2030-01-08' });
  expect(lastDay).toEqual([Date.parse('2030-01-08T03:30:00Z')]); // 09:00 local: exactly 24 hours from server now.
  await book(Date.parse('2030-01-08T03:30:00Z'), 'Exact horizon boundary');
  await expect(book(Date.parse('2030-01-08T03:40:00Z'), 'Beyond horizon')).rejects.toThrow(/hours, notice or horizon/);
  await configured(owner, { capacity: 1 });
  expect(await visitor.query(api.appointments.availability, { ...availability, date: '2030-01-13' })).toEqual([]);
  await expect(book(Date.parse('2030-01-13T04:30:00Z'), 'Closed Sunday')).rejects.toThrow(/hours, notice or horizon/);
  await expect(configured(owner, { timeZone: 'Invalid/Zone' })).rejects.toThrow(/valid IANA time zone/);
  await expect(configured(owner, { capacity: 0 })).rejects.toThrow(/Check capacity/);

  const hours = Array.from({ length: 7 }, (_, i) => i === 0 ? { closed: false, open: 60, close: 240 } : { closed: false, open: 540, close: 1020 });
  await configured(owner, { timeZone: 'America/New_York', capacity: 1, durationMinutes: 30, afterBufferMinutes: 0, startSpacingMinutes: 30, minimumNoticeMinutes: 0, horizonDays: 90, hours });
  await page.reload();
  await expect(page.getByRole('region', { name: 'Appointment settings', exact: true }).getByLabel('Business time zone')).toHaveValue('America/New_York');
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
    await expect(storefront.getByText('All dates and times use America/New_York.', { exact: true })).toBeVisible();
    await expect(storefront.getByRole('button', { name: '01:30 GMT-5', exact: true })).toBeVisible();
    await expect(storefront.getByRole('button', { name: /^02:00(?: |$)/ })).toHaveCount(0);
    await expect(storefront.getByRole('button', { name: /^02:30(?: |$)/ })).toHaveCount(0);
    await storefront.getByRole('button', { name: '03:00 GMT-4', exact: true }).click();
    await storefront.getByLabel('Your name').fill('DST visitor');
    await storefront.getByLabel('Phone number').fill('9876543210');
    await storefront.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
    await expect(storefront.getByRole('heading', { name: 'Appointment confirmed', exact: true })).toBeVisible();
    await expect(storefront.getByText('10 Mar 2030, 03:00 GMT-4', { exact: true })).toBeVisible();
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
    await expect(laterFold).toBeVisible();
    await expect(storefront.getByRole('button', { name: '02:00 GMT+11', exact: true })).toHaveCount(0);
    await laterFold.click();
    await storefront.getByLabel('Your name').fill('Later repeated hour');
    await storefront.getByLabel('Phone number').fill('9876543210');
    await storefront.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
    await expect(storefront.getByRole('heading', { name: 'Appointment confirmed', exact: true })).toBeVisible();
    await expect(storefront.getByText('7 Apr 2030, 02:00 GMT+10', { exact: true })).toBeVisible();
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
  await expect(capabilities.getByText('Capabilities saved as a draft. Your live website has not changed.', { exact: true })).toBeVisible();
  await capabilities.getByRole('button', { name: 'Preview capability draft', exact: true }).click();
  await capabilities.getByRole('button', { name: 'Approve capability draft', exact: true }).click();
  await expect(capabilities.getByText('Capability draft approved. Publish your website to make it public.', { exact: true })).toBeVisible();
  const settings = page.getByRole('region', { name: 'Appointment settings', exact: true });
  await settings.getByLabel('Shared concurrent capacity').fill('1');
  await settings.getByLabel('Default duration (minutes)').fill('30');
  await settings.getByLabel('Default after-buffer (minutes)').fill('10');
  await settings.getByLabel('Start-time spacing (minutes)').fill('10');
  await settings.getByRole('button', { name: 'Save appointment settings', exact: true }).click();
  await expect(settings.getByText('Appointment settings saved.', { exact: true })).toBeVisible();
  const service = page.getByRole('region', { name: 'New service', exact: true });
  await service.getByLabel('Service name').fill('Appointment after inquiry');
  await service.getByLabel('Price (INR)').fill('300');
  await service.getByRole('button', { name: 'Save service draft', exact: true }).click();
  const saved = page.getByRole('region', { name: 'Service: Appointment after inquiry', exact: true });
  await saved.getByRole('button', { name: 'Publish service', exact: true }).click();
  await expect(saved.getByText('Published', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Inquiry forms', exact: true }).first().click();
  await page.getByRole('link', { name: 'Add form', exact: true }).click();
  await page.getByLabel('Form title', { exact: true }).fill('Preferred visit inquiry');
  await page.getByRole('button', { name: 'Add date field', exact: true }).click();
  await page.getByLabel('Field 1 label', { exact: true }).fill('Preferred visit date');
  await page.getByLabel('Field 1 required', { exact: true }).check();
  await page.getByRole('button', { name: 'Save form draft', exact: true }).click();
  await expect(page.getByText('Form draft saved. Publish your website to make it public.', { exact: true })).toBeVisible();
  const formPath = new URL(page.url()).pathname;
  await page.goto(`/dashboard/${owner.businessId}`);
  const website = page.getByRole('region', { name: 'Website', exact: true });
  await website.getByLabel('Website template', { exact: true }).selectOption('studio');
  await website.getByLabel('Background color', { exact: true }).fill('#10251e');
  await website.getByLabel('Text color', { exact: true }).fill('#ffffff');
  await website.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(website.getByText('Draft saved. Your live website has not changed.', { exact: true })).toBeVisible();
  await website.getByRole('button', { name: 'Publish website', exact: true }).click();
  await expect(website.getByText('Website published.', { exact: true })).toBeVisible();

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
    await expect(booking.getByRole('button', { name: '10:00', exact: true })).toBeVisible();
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const context = { businessId: owner.businessId, hostname: 'appointment-inquiry.localhost' };
    const published = (await anonymous.query(api.appointments.catalog, { ...context, paginationOpts: { numItems: 20, cursor: null } })).page[0];
    const availability = { ...context, serviceId: published.serviceId, date: '2030-01-07', currentMinute: now.getTime() };
    const before = await anonymous.query(api.appointments.availability, availability);
    expect(before).toContain(Date.parse('2030-01-07T04:30:00Z'));
    const inquiry = visitor.getByRole('form', { name: 'Preferred visit inquiry', exact: true });
    await inquiry.getByLabel('Preferred visit date', { exact: false }).fill('2030-01-07');
    await inquiry.getByRole('button', { name: 'Send inquiry', exact: true }).click();
    await expect(visitor.getByRole('region', { name: 'Preferred visit inquiry confirmation', exact: true })).toBeVisible();
    await expect(visitor.getByText('Dates collect information only. This inquiry does not place an order or book an appointment.', { exact: true })).toBeVisible();
    expect(await anonymous.query(api.appointments.availability, availability)).toEqual(before);
    await page.reload();
    await expect(page.getByRole('region', { name: 'Confirmed appointments', exact: true }).getByText('No confirmed appointments yet.', { exact: true })).toBeVisible();
    await page.goto(formPath);
    await page.getByRole('link', { name: 'Review submission', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Preferred visit inquiry — submission', exact: true })).toBeVisible();
    await expect(page.getByText('2030-01-07', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('2030-01-07', { exact: true })).toBeVisible();
    await booking.getByRole('button', { name: '10:00', exact: true }).click();
    await booking.getByLabel('Your name').fill('Actual appointment visitor');
    await booking.getByLabel('Phone number').fill('9876543210');
    await booking.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
    await expect(visitor.getByRole('heading', { name: 'Appointment confirmed', exact: true })).toBeVisible();
    await page.goto(`/dashboard/${owner.businessId}`);
    await expect(page.getByRole('region', { name: 'Confirmed appointments', exact: true }).getByText('Actual appointment visitor', { exact: true })).toBeVisible();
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

});
