import { visible, text, count } from './private-assertions';
import { ConvexHttpClient } from 'convex/browser';
import { test, expect, type Page } from '@playwright/test';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';

const fixtures: Awaited<ReturnType<typeof provisionCapabilityBusiness>>[] = [];
test.afterEach(async () => { for (const owner of fixtures.splice(0)) await ownerAccess(owner, false); });
async function prepare(page: Page, hostname: string, role: 'a' | 'b' = 'a') {
  const owner = await provisionCapabilityBusiness(await signIn(page, role)); fixtures.push(owner);
  const businessId = owner.businessId as Id<'businesses'>, client = await directClient(page);
  await client.mutation(api.sites.saveHostname, { businessId, hostname });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Analytics shop', description: '', contact: '' });
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: false, appointments: false, forms: true } });
  const review = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: review.revision });
  const formId = await client.mutation(api.forms.save, { businessId, definition: { title: 'Ask the shop', description: '', fields: [{ id: 'message', label: 'Your message', type: 'text', required: true, choices: [] }] } });
  await client.mutation(api.sites.publish, { businessId });
  return { businessId, client, hostname, formId, owner };
}

test('owner sees persisted public visits and saved inquiries without counting preview, private pages, reloads or invalid submissions', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, 'analytics-journey.localhost');
  await page.goto(`/dashboard/${shop.businessId}`);
  await page.getByRole('link', { name: 'Website analytics', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Website analytics', exact: true })).toBeVisible();
  await expect(page.getByLabel('Storefront visits', { exact: true })).toHaveText('0');
  await expect(page.getByLabel('Saved inquiries', { exact: true })).toHaveText('0');
  await expect(page.getByLabel('Saved order requests', { exact: true })).toHaveCount(0);
  await page.goto(`/dashboard/${shop.businessId}`);
  await page.getByRole('button', { name: 'Preview draft', exact: true }).click();
  await page.goto(`/dashboard/${shop.businessId}/analytics`);
  await expect(page.getByLabel('Storefront visits', { exact: true })).toHaveText('0');
  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await visitors.newPage();
    await visitor.goto(`http://${shop.hostname}:3000/?phone=must-not-collect#private-must-not-collect`);
    await expect(page.getByLabel('Storefront visits', { exact: true })).toHaveText('1');
    await visitor.reload();
    const form = visitor.getByRole('form', { name: 'Ask the shop', exact: true });
    await form.getByRole('button', { name: 'Send inquiry' }).click();
    await expect(form.getByText('Your message is required.', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Saved inquiries', { exact: true })).toHaveText('0');
    await form.getByLabel('Your message', { exact: false }).fill('Private inquiry contents');
    await form.getByRole('button', { name: 'Send inquiry' }).click();
    await expect(visitor.getByRole('status').filter({ hasText: 'Inquiry sent' })).toBeVisible();
    await expect(page.getByLabel('Saved inquiries', { exact: true })).toHaveText('1');
    await expect(page.getByLabel('Storefront visits', { exact: true })).toHaveText('1');
    await page.reload();
    await expect(page.getByLabel('Saved inquiries', { exact: true })).toHaveText('1');
    await visitor.goto(`http://${shop.hostname}:3000/order`);
    await expect(visitor.getByRole('heading', { name: 'Order link unavailable' })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByLabel('Storefront visits', { exact: true })).toHaveText('1');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const second = await browser.newContext();
    try { const other = await second.newPage(); await other.goto(`http://${shop.hostname}:3000`); await expect(page.getByLabel('Storefront visits', { exact: true })).toHaveText('2'); }
    finally { await second.close(); }
  } finally { await visitors.close(); }
});

test('optional PostHog is explicitly configured, sends only anonymous visits and cannot break built-in metrics when the collector fails', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, 'analytics-provider.localhost');
  await shop.client.mutation(api.capabilities.save, { businessId: shop.businessId, capabilities: { commerce: false, appointments: true, forms: true } });
  const preview = await shop.client.mutation(api.capabilities.preview, { businessId: shop.businessId });
  await shop.client.mutation(api.capabilities.approve, { businessId: shop.businessId, revision: preview.revision });
  await shop.client.mutation(api.sites.publish, { businessId: shop.businessId });
  const serviceId = await shop.client.mutation(api.appointments.saveService, { businessId: shop.businessId, details: { name: 'Private analytics booking', description: '', pricePaise: 10000, durationMinutes: null, afterBufferMinutes: null } });
  await shop.client.mutation(api.appointments.publishService, { businessId: shop.businessId, serviceId, publish: true });
  await page.goto(`/dashboard/${shop.businessId}/analytics`);
  await expect(page.getByLabel('Enable PostHog visits', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Enable PostHog visits', { exact: true })).not.toBeChecked();
  const deliveries: { body: Record<string, unknown>; referrer: string | null; correctDestination: boolean }[] = [];
  async function visitorContext() {
    const context = await browser.newContext();
    await context.route('https://*.i.posthog.com/**', async route => {
      const request = route.request();
      if (request.method() === 'POST') deliveries.push({ body: request.postDataJSON(), referrer: await request.headerValue('referer'), correctDestination: request.url() === 'https://eu.i.posthog.com/i/v0/e/' });
      await route.fulfill({ status: request.method() === 'OPTIONS' ? 204 : 503, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }, body: request.method() === 'OPTIONS' ? '' : '{}' });
    });
    return context;
  }
  const off = await visitorContext();
  try {
    const visitor = await off.newPage(); await visitor.goto(`http://${shop.hostname}:3000`);
    await expect(page.getByLabel('Storefront visits', { exact: true })).toHaveText('1');
    await expect(visitor.getByRole('form', { name: 'Ask the shop', exact: true })).toBeVisible();
    expect(deliveries.length).toBe(0);
  } finally { await off.close(); }
  await page.getByLabel('Enable PostHog visits', { exact: true }).check();
  await page.getByLabel('PostHog region', { exact: true }).selectOption('eu');
  await page.getByLabel('Public project token', { exact: true }).fill('phc_testProject000000000000');
  await page.getByRole('button', { name: 'Save analytics integration', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Analytics integration saved.' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Enable PostHog visits', { exact: true })).toBeChecked();
  await expect(page.getByLabel('PostHog region', { exact: true })).toHaveValue('eu');
  const enabled = await visitorContext();
  try {
    const visitor = await enabled.newPage();
    await visitor.goto(`http://${shop.hostname}:3000/?phone=do-not-collect#private-do-not-collect`);
    await expect(page.getByLabel('Storefront visits', { exact: true })).toHaveText('2');
    await expect.poll(() => deliveries.length).toBe(1);
    const delivery = deliveries[0];
    expect(delivery.correctDestination).toBe(true);
    expect(delivery.referrer === null).toBe(true);
    expect(Object.keys(delivery.body).sort()).toEqual(['api_key', 'distinct_id', 'event', 'properties']);
    expect(delivery.body.event === 'storefront_visit').toBe(true);
    expect(delivery.body.api_key === 'phc_testProject000000000000').toBe(true);
    expect(/^[a-f0-9-]{36}$/.test(String(delivery.body.distinct_id))).toBe(true);
    const properties = delivery.body.properties as Record<string, unknown>;
    expect(Object.keys(properties).sort()).toEqual(['$geoip_disable', '$ip', '$process_person_profile']);
    expect(properties.$process_person_profile === false && properties.$geoip_disable === true && properties.$ip === '0.0.0.0').toBe(true);
    const form = visitor.getByRole('form', { name: 'Ask the shop', exact: true });
    await form.getByLabel('Your message', { exact: false }).fill('Private response content is not analytics.');
    await form.getByRole('button', { name: 'Send inquiry' }).click();
    await expect(visitor.getByRole('status').filter({ hasText: 'Inquiry sent' })).toBeVisible();
    await expect(page.getByLabel('Saved inquiries', { exact: true })).toHaveText('1');
    await visitor.reload();
    await expect(visitor.getByRole('form', { name: 'Ask the shop', exact: true })).toBeVisible();
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const booking = await anonymous.action(api.appointmentLinks.book, { businessId: shop.businessId, hostname: shop.hostname, serviceId, startsAt: Date.parse('2030-01-07T12:00:00+05:30'), visitorName: 'Private booking visitor', phone: '9876543210' });
    await text(page.getByLabel('Website bookings', { exact: true }), '1');
    const privateUrl = `http://${shop.hostname}:3000/appointment#${new URLSearchParams({ businessId: shop.businessId, appointmentId: booking.appointmentId, token: booking.token })}`;
    try { await visitor.goto(privateUrl); } catch { throw new Error('Could not open the private appointment view.'); }
    await visible(visitor.getByRole('heading', { name: 'Your confirmed appointment', exact: true }));
    try { await visitor.reload(); } catch { throw new Error('Could not reload the private appointment view.'); }
    await visible(visitor.getByRole('heading', { name: 'Your confirmed appointment', exact: true }));

    expect(deliveries.length).toBe(1);
  } finally { await enabled.close(); }
  let ownerDeliveries = 0;
  await page.route('https://*.i.posthog.com/**', async route => { ownerDeliveries++; await route.abort(); });
  await page.goto(`/dashboard/${shop.businessId}`);
  await page.getByRole('button', { name: 'Preview draft', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Draft preview', exact: true })).toBeVisible();
  await page.goto(`/dashboard/${shop.businessId}/analytics`);
  expect(ownerDeliveries).toBe(0);
  await page.getByLabel('Enable PostHog visits', { exact: true }).uncheck();
  await page.getByRole('button', { name: 'Save analytics integration', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Analytics integration saved.' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Enable PostHog visits', { exact: true })).not.toBeChecked();
  await expect(page.getByLabel('Public project token', { exact: true })).toHaveValue('');
  const disabled = await visitorContext();
  try {
    const visitor = await disabled.newPage(); await visitor.goto(`http://${shop.hostname}:3000`);
    await expect(page.getByLabel('Storefront visits', { exact: true })).toHaveText('3');
    await expect(visitor.getByRole('form', { name: 'Ask the shop', exact: true })).toBeVisible();
    expect(deliveries.length).toBe(1);
  } finally { await disabled.close(); }
});

test('analytics independently isolates owners, configurations and records and validates public business/hostname publication context', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const a = await prepare(page, 'analytics-isolation-a.localhost');
  const bContext = await browser.newContext(), outsiderContext = await browser.newContext(), anonymousContext = await browser.newContext();
  try {
    const bPage = await bContext.newPage(), outsiderPage = await outsiderContext.newPage();
    const b = await prepare(bPage, 'analytics-isolation-b.localhost', 'b');
    const draftOwner = await provisionCapabilityBusiness(a.owner); fixtures.push(draftOwner);
    const draft = { businessId: draftOwner.businessId as Id<'businesses'>, hostname: 'analytics-unpublished.localhost' };
    await a.client.mutation(api.sites.saveHostname, draft);
    await a.client.mutation(api.sites.saveDraft, { businessId: draft.businessId, title: 'Unpublished analytics site', description: '', contact: '' });
    await signIn(outsiderPage, 'outsider');
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const aClient = await directClient(page), bClient = await directClient(bPage), outsider = await directClient(outsiderPage);
    const period = { throughDay: Math.floor(Date.now() / 86_400_000), days: 30 as const };
    for (const client of [anonymous, bClient, outsider]) {
      await expect(client.query(api.analytics.traffic, { businessId: a.businessId, ...period })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.analytics.conversions, { businessId: a.businessId, ...period, workflow: 'inquiries' })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.analytics.configuration, { businessId: a.businessId })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.analytics.saveConfiguration, { businessId: a.businessId, enabled: true, region: 'eu', projectToken: 'phc_foreignProject000000000' })).rejects.toThrow(/Sign in again|unavailable to your account/);
    }
    await expect(aClient.mutation(api.analytics.saveConfiguration, { businessId: b.businessId, enabled: true, region: 'us', projectToken: 'phc_foreignProject000000000' })).rejects.toThrow(/unavailable to your account/);
    await expect(aClient.mutation(api.analytics.saveConfiguration, { businessId: a.businessId, enabled: true, region: 'us', projectToken: 'phx_notARealSecret' })).rejects.toThrow(/public project token/);
    await expect(aClient.mutation(api.analytics.saveConfiguration, { businessId: a.businessId, enabled: true, region: 'https://collector.invalid' as 'us', projectToken: 'phc_testProject000000000000' })).rejects.toThrow(/region/);
    await bClient.mutation(api.analytics.saveConfiguration, { businessId: b.businessId, enabled: true, region: 'eu', projectToken: 'phc_bOnlyProject0000000000' });
    expect((await aClient.query(api.analytics.configuration, { businessId: a.businessId })).enabled).toBe(false);
    expect((await bClient.query(api.analytics.configuration, { businessId: b.businessId })).enabled).toBe(true);
    const visitId = crypto.randomUUID();
    for (const invalid of [
      { businessId: a.businessId, hostname: b.hostname, visitId },
      { businessId: a.businessId, hostname: 'unknown-analytics.localhost', visitId },
      { businessId: a.businessId, hostname: 'localhost', visitId },
      { businessId: draft.businessId, hostname: draft.hostname, visitId },
      { businessId: a.businessId, hostname: a.hostname, visitId: 'not-a-visit' },
    ]) {
      const result = await anonymous.mutation(api.analytics.recordVisit, invalid);
      expect(result.recorded).toBe(false); expect(result.external === null).toBe(true);
    }
    const sameVisit = { businessId: a.businessId, hostname: a.hostname, visitId };
    const duplicate = await Promise.all([anonymous.mutation(api.analytics.recordVisit, sameVisit), anonymous.mutation(api.analytics.recordVisit, sameVisit)]);
    expect(duplicate.filter(result => result.recorded).length).toBe(1);
    expect((await anonymous.mutation(api.analytics.recordVisit, { businessId: b.businessId, hostname: b.hostname, visitId })).recorded).toBe(true);
    const submit = (shop: typeof a) => anonymous.mutation(api.forms.submit, { businessId: shop.businessId, hostname: shop.hostname, formId: shop.formId, revision: 1, answers: [{ fieldId: 'message', value: 'Same content, distinct saved inquiries' }] });
    await submit(a); await submit(b); await submit(b);
    await page.goto(`/dashboard/${a.businessId}/analytics`);
    await text(page.getByLabel('Saved inquiries', { exact: true }), '1');
    await text(page.getByLabel('Storefront visits', { exact: true }), '1');
    await bPage.goto(`/dashboard/${b.businessId}/analytics`);
    await text(bPage.getByLabel('Saved inquiries', { exact: true }), '2');
    await text(bPage.getByLabel('Storefront visits', { exact: true }), '1');
    await aClient.mutation(api.sites.saveHostname, { businessId: a.businessId, hostname: 'analytics-isolation-moved.localhost' });
    expect((await anonymous.mutation(api.analytics.recordVisit, { ...sameVisit, visitId: crypto.randomUUID() })).recorded).toBe(false);
    expect((await anonymous.mutation(api.analytics.recordVisit, { businessId: a.businessId, hostname: 'ANALYTICS-ISOLATION-MOVED.LOCALHOST.:3000', visitId: crypto.randomUUID() })).recorded).toBe(true);
    await text(page.getByLabel('Storefront visits', { exact: true }), '2');
    await text(bPage.getByLabel('Storefront visits', { exact: true }), '1');
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${a.businessId}/analytics`)}`);
    await expect(page).toHaveURL(`/dashboard/${a.businessId}/analytics`);
    const anonymousPage = await anonymousContext.newPage();
    await anonymousPage.goto(`http://localhost:3000/dashboard/${a.businessId}/analytics`);
    await expect(anonymousPage).toHaveURL(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${a.businessId}/analytics`)}`);
    const revoked = await directClient(page);
    await ownerAccess(a.owner, false);
    await expect(revoked.query(api.analytics.traffic, { businessId: a.businessId, ...period })).rejects.toThrow(/unavailable to your account/);
    await expect(revoked.query(api.analytics.conversions, { businessId: a.businessId, ...period, workflow: 'orders' })).rejects.toThrow(/unavailable to your account/);
    await expect(revoked.query(api.analytics.configuration, { businessId: a.businessId })).rejects.toThrow(/unavailable to your account/);
    await expect(revoked.mutation(api.analytics.saveConfiguration, { businessId: a.businessId, enabled: false, region: 'us', projectToken: '' })).rejects.toThrow(/unavailable to your account/);
    await visible(page.getByRole('heading', { name: 'Workspace unavailable', exact: true }));
    await count(page.getByLabel('Saved inquiries', { exact: true }), 0);
  } finally { await bContext.close(); await outsiderContext.close(); await anonymousContext.close(); }
});

test('website booking counts exclude real phone and walk-in records, use creation date and retain history after capability withdrawal', async ({ page }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, 'analytics-booking-sources.localhost');
  const creationDay = Math.floor(Date.now() / 86_400_000);
  await shop.client.mutation(api.capabilities.save, { businessId: shop.businessId, capabilities: { commerce: false, appointments: true, forms: true } });
  const review = await shop.client.mutation(api.capabilities.preview, { businessId: shop.businessId });
  await shop.client.mutation(api.capabilities.approve, { businessId: shop.businessId, revision: review.revision });
  await shop.client.mutation(api.sites.publish, { businessId: shop.businessId });
  const serviceId = await shop.client.mutation(api.appointments.saveService, { businessId: shop.businessId, details: { name: 'Source-counted service', description: '', pricePaise: 50000, durationMinutes: null, afterBufferMinutes: null } });
  await shop.client.mutation(api.appointments.publishService, { businessId: shop.businessId, serviceId, publish: true });
  const phoneId = await shop.client.mutation(api.appointmentManual.book, { businessId: shop.businessId, serviceId, source: 'phone', localStartsAt: '2030-01-07T10:00' });
  const walkInId = await shop.client.mutation(api.appointmentManual.book, { businessId: shop.businessId, serviceId, source: 'walk-in', localStartsAt: '2030-01-07T11:00' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const input = { businessId: shop.businessId, hostname: shop.hostname, serviceId, startsAt: Date.parse('2030-01-07T12:00:00+05:30'), visitorName: 'Website source visitor', phone: '9876543210' };
  await anonymous.action(api.appointmentLinks.book, input).then(() => undefined);
  await expect(anonymous.action(api.appointmentLinks.book, input).then(() => true)).rejects.toThrow(/no longer available/);
  const records = await shop.client.query(api.appointments.ownerList, { businessId: shop.businessId, paginationOpts: { cursor: null, numItems: 20 } });
  expect(records.page.map(record => record.source).sort()).toEqual(['phone', 'walk-in', 'website']);
  await page.goto(`/dashboard/${shop.businessId}/analytics`);
  await text(page.getByLabel('Website bookings', { exact: true }), '1');
  await text(page.getByLabel('Storefront visits', { exact: true }), '0');
  await page.getByLabel('Reporting period (UTC)', { exact: true }).selectOption('7');
  await text(page.getByLabel('Website bookings', { exact: true }), '1');
  const client = await directClient(page);
  const yesterday = await client.query(api.analytics.conversions, { businessId: shop.businessId, throughDay: creationDay - 1, days: 1, workflow: 'appointments' });
  expect(yesterday.count).toBe(0);
  await client.mutation(api.capabilities.save, { businessId: shop.businessId, capabilities: { commerce: false, appointments: false, forms: false } });
  const withdrawal = await client.mutation(api.capabilities.preview, { businessId: shop.businessId });
  await client.mutation(api.capabilities.approve, { businessId: shop.businessId, revision: withdrawal.revision });
  await client.mutation(api.sites.publish, { businessId: shop.businessId });
  await page.reload();
  await text(page.getByLabel('Website bookings', { exact: true }), '1');
  await count(page.getByLabel('Saved inquiries', { exact: true }), 0);
  await expect(anonymous.action(api.appointmentLinks.book, { ...input, startsAt: Date.parse('2030-01-07T13:00:00+05:30') }).then(() => true)).rejects.toThrow(/not available/);
  await client.mutation(api.appointmentChanges.ownerReschedule, { businessId: shop.businessId, appointmentId: phoneId, expectedVersion: 0, startsAt: Date.parse('2030-01-07T13:00:00+05:30') });
  await client.mutation(api.appointmentChanges.ownerCancel, { businessId: shop.businessId, appointmentId: walkInId, expectedVersion: 0 });
  const preserved = await client.query(api.appointments.ownerList, { businessId: shop.businessId, paginationOpts: { cursor: null, numItems: 20 } });
  expect(preserved.page.find(record => record.appointmentId === phoneId)?.source).toBe('phone');
  expect(preserved.page.find(record => record.appointmentId === walkInId)?.source).toBe('walk-in');
  await text(page.getByLabel('Website bookings', { exact: true }), '1');
});

test('anonymous traffic is bounded and marked capped while oversized conversion reports show unavailable rather than partial totals', async ({ page }) => {
  test.setTimeout(180_000);
  const shop = await prepare(page, 'analytics-pilot-limits.localhost');
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  let admitted = 0;
  for (let offset = 0; offset < 1001; offset += 4) {
    const visits = await Promise.all(Array.from({ length: Math.min(4, 1001 - offset) }, () => anonymous.mutation(api.analytics.recordVisit, { businessId: shop.businessId, hostname: shop.hostname, visitId: crypto.randomUUID() })));
    admitted += visits.filter(visit => visit.recorded).length;
  }
  expect(admitted).toBe(1000);
  await page.goto(`/dashboard/${shop.businessId}/analytics`);
  await text(page.getByLabel('Storefront visits', { exact: true }), '1000');
  await visible(page.getByText('Traffic capped: at least one day reached the 1,000-visit pilot allowance.', { exact: true }));
  const client = await directClient(page);
  const fields = Array.from({ length: 20 }, (_, i) => ({ id: `field-${i}`, label: `Field ${i + 1}`, type: 'text' as const, required: true, choices: [] }));
  const formId = await client.mutation(api.forms.save, { businessId: shop.businessId, definition: { title: 'Large inquiry responses', description: '', fields } });
  await client.mutation(api.sites.publish, { businessId: shop.businessId });
  for (let offset = 0; offset < 60; offset += 4) await Promise.all(Array.from({ length: 4 }, () => anonymous.mutation(api.forms.submit, { businessId: shop.businessId, hostname: shop.hostname, formId, revision: 1, answers: fields.map(field => ({ fieldId: field.id, value: 'x'.repeat(2000) })) })));
  await text(page.getByLabel('Saved inquiries', { exact: true }), 'Unavailable');
  await visible(page.getByText('This period exceeds the 1,000-row or 2 MB reporting budget. Choose a shorter period; no partial total is shown.', { exact: true }));
  const owner = await directClient(page);
  const saved = await owner.query(api.forms.listSubmissions, { businessId: shop.businessId, formId, paginationOpts: { cursor: null, numItems: 100 } });
  expect(saved.isDone).toBe(true); expect(saved.page.length).toBe(60);
  await page.reload();
  await text(page.getByLabel('Storefront visits', { exact: true }), '1000');
  await text(page.getByLabel('Saved inquiries', { exact: true }), 'Unavailable');
});
