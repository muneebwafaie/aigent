import { test, expect, type Page, type Locator } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';

// Approved seam: real owner/storefront journeys and public application APIs on isolated Convex.
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, actionTimeout: 15000 });
const fixtures: Awaited<ReturnType<typeof provisionCapabilityBusiness>>[] = [];
test.afterEach(async () => { for (const identity of fixtures.splice(0)) await ownerAccess(identity, false); });
async function prepare(page: Page, hostname: string, capabilities = { commerce: false, appointments: false, forms: true }) {
  const identity = await provisionCapabilityBusiness(await signIn(page, 'a')); fixtures.push(identity);
  const businessId = identity.businessId as Id<'businesses'>, client = await directClient(page);
  await client.mutation(api.capabilities.save, { businessId, capabilities });
  const review = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: review.revision });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Phone business live', description: 'Published introduction', contact: '' });
  await client.mutation(api.sites.saveHostname, { businessId, hostname });
  const formId = await client.mutation(api.forms.save, { businessId, definition: { title: 'Phone inquiry', description: '', fields: [{ id: 'message', label: 'Message', type: 'text', required: true, choices: [] }] } });
  await client.mutation(api.sites.publish, { businessId });
  return { identity, businessId, client, formId, hostname, anonymous: new ConvexHttpClient(process.env.CONVEX_E2E_URL!) };
}
async function fitsPhone(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}
async function touchTarget(control: Locator) {
  const box = await control.boundingBox();
  expect(box).not.toBeNull(); expect(box!.height).toBeGreaterThanOrEqual(44); expect(box!.width).toBeGreaterThanOrEqual(44);
}

test('phone overview exposes relevant metrics, exact inquiry review and private preview with desktop editing guidance', async ({ page, browser }) => {
  test.setTimeout(120000);
  const shop = await prepare(page, 'phone-overview.localhost');
  const visitorContext = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
  try {
    const visitor = await visitorContext.newPage();
    await visitor.goto(`http://${shop.hostname}:3000`);
    const form = visitor.getByRole('form', { name: 'Phone inquiry', exact: true });
    await form.getByLabel('Message', { exact: false }).fill('Phone alteration request');
    await form.getByRole('button', { name: 'Send inquiry', exact: true }).tap();
    await expect(visitor.getByRole('status').filter({ hasText: 'Inquiry sent' })).toBeVisible();
    await shop.client.mutation(api.sites.saveDraft, { businessId: shop.businessId, title: 'Private phone draft', description: 'Saved but unpublished', contact: '' });
    await page.goto(`/dashboard/${shop.businessId}`);
    const overview = page.getByRole('region', { name: 'Business overview', exact: true });
    await expect(overview).toBeVisible();
    await expect(overview.getByLabel('Storefront visits', { exact: true })).toHaveText('1');
    await expect(overview.getByLabel('Saved inquiries', { exact: true })).toHaveText('1');
    await expect(overview.getByLabel('Saved order requests', { exact: true })).toHaveCount(0);
    await expect(overview.getByRole('link', { name: 'All appointment records', exact: true })).toHaveCount(0);
    await expect(page.getByText('Use a desktop for website editing, bulk catalog work and advanced configuration.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save business name', exact: true })).toBeHidden();
    const attention = overview.getByRole('region', { name: 'Needs attention', exact: true });
    await attention.getByRole('link', { name: 'Open record', exact: true }).tap();
    await expect(page.getByText('Phone alteration request', { exact: true })).toBeVisible();
    await touchTarget(page.getByRole('button', { name: 'Mark reviewed', exact: true }));
    await page.getByRole('button', { name: 'Mark reviewed', exact: true }).tap();
    await expect(page.getByText('Inquiry reviewed.', { exact: true })).toBeVisible();
    await page.goto(`/dashboard/${shop.businessId}`);
    await expect(attention.getByText('No attention items in this snapshot.', { exact: true })).toBeVisible();
    const previewLink = overview.getByRole('link', { name: 'Website preview', exact: true });
    await touchTarget(previewLink); await previewLink.focus(); await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/dashboard/${shop.businessId}/preview`);
    await expect(page.getByRole('region', { name: 'Draft preview', exact: true })).toContainText('Private phone draft');
    await expect(page.getByRole('button', { name: 'Save draft', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Publish website', exact: true })).toHaveCount(0);
    await fitsPhone(page);
    await page.setViewportSize({ width: 320, height: 740 });
    await fitsPhone(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await visitor.reload();
    await expect(visitor.getByRole('heading', { name: 'Phone business live', exact: true })).toBeVisible();
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${shop.businessId}/preview`)}`);
    await expect(page).toHaveURL(`/dashboard/${shop.businessId}/preview`);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/dashboard/${shop.businessId}`);
    await expect(page.getByRole('button', { name: 'Save business name', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publish website', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Preview draft', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Draft preview', exact: true })).toContainText('Private phone draft');
  } finally { await visitorContext.close(); }
});

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
test('phone stock and competing request actions preserve commitments, fulfillment, stale edits and desktop catalog access', async ({ page, browser }) => {
  test.setTimeout(150000);
  const shop = await prepare(page, 'phone-stock.localhost', { commerce: true, appointments: false, forms: false });
  const site = await shop.client.query(api.sites.getDraft, { businessId: shop.businessId });
  const token = await page.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
  const upload = await page.request.post(`${site.mediaBase}/media/upload?businessId=${shop.businessId}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, data: png });
  expect(upload.status()).toBe(201);
  const product = await shop.client.mutation(api.products.save, { businessId: shop.businessId, name: 'Phone linen', description: 'Phone stock selection', pricePaise: 50000, photoIds: [(await upload.json()).mediaId], variants: [{ size: 'M', color: 'Blue' }] });
  await shop.client.mutation(api.products.review, { businessId: shop.businessId, productId: product.productId });
  await shop.client.mutation(api.products.publish, { businessId: shop.businessId, productId: product.productId, revision: product.revision });
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Collect at counter' });
  const reference = { businessId: shop.businessId, productId: product.productId, variantId: product.variants[0].id };
  await page.goto(`/dashboard/${shop.businessId}`);
  await page.getByRole('region', { name: 'Business overview', exact: true }).getByRole('link', { name: 'Products and stock', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Products', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New product', exact: true })).toBeHidden();
  await expect(page.getByRole('link', { name: 'Import spreadsheet', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Update stock: Phone linen', exact: true }).tap();
  const stock = page.getByRole('region', { name: 'Online stock allocation', exact: true });
  await stock.getByLabel('Stock variant', { exact: true }).selectOption(reference.variantId);
  await stock.getByLabel('Quantity', { exact: true }).fill('1');
  await stock.getByRole('button', { name: 'Record adjustment', exact: true }).tap();
  await expect(stock).toContainText('Available online: 1');
  await expect(page.getByRole('region', { name: 'Product editor', exact: true })).toBeHidden();
  await fitsPhone(page);
  const visitorContext = await browser.newContext({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true });
  const secondContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    const visitor = await visitorContext.newPage();
    await visitor.goto(`http://${shop.hostname}:3000`);
    const listing = visitor.getByRole('article', { name: 'Phone linen', exact: true });
    await listing.getByLabel('Size and color', { exact: true }).selectOption(reference.variantId);
    await expect(listing).toContainText('Available online: 1');
    const requests = [];
    for (const shopperName of ['Phone first', 'Phone second']) {
      const secret = await shop.anonymous.action(api.orderLinks.prepare, {});
      const saved = await shop.anonymous.action(api.orderLinks.submit, { businessId: shop.businessId, hostname: shop.hostname, token: secret, items: [{ productId: reference.productId, variantId: reference.variantId, quantity: 1, expectedUnitPricePaise: 50000 }], shopperName, phone: '9876543210', pickupArrangement: 'Counter' });
      requests.push({ ...saved, secret, shopperName });
    }
    const second = await secondContext.newPage(); await signIn(second, 'a');
    await page.goto(`/dashboard/${shop.businessId}/orders/${requests[0].orderId}`);
    await second.goto(`/dashboard/${shop.businessId}/orders/${requests[1].orderId}`);
    await touchTarget(page.getByRole('button', { name: 'Accept request', exact: true }));
    await Promise.all([page.getByRole('button', { name: 'Accept request', exact: true }).tap(), second.getByRole('button', { name: 'Accept request', exact: true }).tap()]);
    await expect.poll(async () => (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page.map(order => order.acceptanceStatus).sort()).toEqual(['accepted', 'requested']);
    const saved = await Promise.all(requests.map(request => shop.anonymous.query(api.orders.privateView, { businessId: shop.businessId, orderId: request.orderId, token: request.secret })));
    const winner = saved[0]!.acceptanceStatus === 'accepted' ? page : second, loser = winner === page ? second : page;
    await expect(loser.getByRole('status', { name: 'Order action result', exact: true })).toContainText('Not enough online stock');
    await loser.getByLabel('Reason shown to shopper', { exact: true }).fill('Unavailable after competing acceptance');
    await loser.getByRole('button', { name: 'Reject request', exact: true }).tap();
    await expect(loser.getByRole('article')).toContainText('Acceptance: rejected');
    await winner.getByRole('button', { name: 'Mark fulfilled', exact: true }).tap();
    await expect(winner.getByRole('article')).toContainText('Fulfillment: fulfilled');
    await expect(winner.getByRole('article')).toContainText('Payment: unpaid');
    expect(await shop.client.query(api.stock.get, reference)).toMatchObject({ allocatedQuantity: 0, committedQuantity: 0, availableQuantity: 0 });
    await expect(listing).toContainText('Available online: 0');
    await page.goto(`/dashboard/${shop.businessId}/products`);
    await page.getByRole('button', { name: 'Update stock: Phone linen', exact: true }).tap();
    await stock.getByLabel('Stock variant', { exact: true }).selectOption(reference.variantId);
    await stock.getByLabel('Quantity', { exact: true }).fill('2');
    await second.goto(`/dashboard/${shop.businessId}/products/${reference.productId}/stock/${reference.variantId}`);
    await second.getByLabel('Quantity', { exact: true }).fill('1');
    await second.getByRole('button', { name: 'Record adjustment', exact: true }).tap();
    await expect(stock).toContainText('Available online: 1');
    await stock.getByRole('button', { name: 'Record adjustment', exact: true }).tap();
    await expect(stock.getByRole('status')).toContainText('changed');
    await stock.getByRole('button', { name: 'Review current stock', exact: true }).tap();
    await stock.getByRole('button', { name: 'Record adjustment', exact: true }).tap();
    await expect(stock).toContainText('Available online: 3');
    await expect(listing).toContainText('Available online: 3');
    await fitsPhone(page);
    await page.goto(`/dashboard/${shop.businessId}/products/import`);
    await expect(page.getByText('Use a desktop for spreadsheet imports and bulk catalog work.', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Assortment CSV file', { exact: true })).toBeHidden();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/dashboard/${shop.businessId}/products`);
    await page.getByRole('button', { name: 'Edit Phone linen', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Product editor', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New product', exact: true })).toBeVisible();
  } finally { await visitorContext.close(); await secondContext.close(); }
});

test('phone availability changes update open storefronts while booked terms, historical records and owner access survive navigation', async ({ page, browser }) => {
  test.setTimeout(150000);
  const shop = await prepare(page, 'phone-availability.localhost', { commerce: false, appointments: true, forms: false });
  await shop.client.mutation(api.appointments.saveSettings, { businessId: shop.businessId, timeZone: 'Asia/Kolkata', model: 'capacity', capacity: 1, durationMinutes: 30, afterBufferMinutes: 10, startSpacingMinutes: 10, minimumNoticeMinutes: 0, changeCutoffMinutes: 60, horizonDays: 14, hours: Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 1020 })) });
  const serviceId = await shop.client.mutation(api.appointments.saveService, { businessId: shop.businessId, details: { name: 'Phone consultation', description: '', pricePaise: 45000, durationMinutes: null, afterBufferMinutes: null } });
  await shop.client.mutation(api.appointments.publishService, { businessId: shop.businessId, serviceId, publish: true });
  const appointmentId = await shop.client.mutation(api.appointmentManual.book, { businessId: shop.businessId, serviceId, source: 'phone', localStartsAt: '2030-01-07T10:00', visitorName: 'Phone appointment' });
  await shop.anonymous.action(api.appointmentLinks.book, { businessId: shop.businessId, hostname: shop.hostname, serviceId, startsAt: Date.parse('2030-01-07T12:00:00+05:30'), visitorName: 'Website appointment', phone: '9876543210' }).then(() => undefined);
  const before = await shop.client.query(api.appointments.ownerGet, { businessId: shop.businessId, appointmentId });
  const visitorContext = await browser.newContext({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true });
  const outsiderContext = await browser.newContext(), anonymousContext = await browser.newContext();
  try {
    const visitor = await visitorContext.newPage(); await visitor.clock.setFixedTime(Date.parse('2030-01-07T03:30:00Z'));
    await visitor.goto(`http://${shop.hostname}:3000`);
    await visitor.getByRole('button', { name: 'Choose Phone consultation', exact: true }).tap();
    await visitor.getByLabel('Appointment date', { exact: true }).fill('2030-01-07');
    await expect(visitor.getByRole('button', { name: '11:00', exact: true })).toBeVisible();
    await page.goto(`/dashboard/${shop.businessId}`);
    const overview = page.getByRole('region', { name: 'Business overview', exact: true });
    await expect(overview.getByLabel('Website bookings', { exact: true })).toHaveText('1');
    await overview.getByRole('link', { name: 'All appointment records', exact: true }).tap();
    await expect(page.getByRole('article', { name: 'Appointment for Phone appointment', exact: true })).toContainText('Source: phone');
    await expect(page.getByRole('article', { name: 'Appointment for Website appointment', exact: true })).toContainText('Source: website');
    await expect(page.getByRole('button', { name: 'Save appointment settings', exact: true })).toBeHidden();
    await overview.getByRole('link', { name: 'Limited availability', exact: true }).tap();
    await expect(page).toHaveURL(`/dashboard/${shop.businessId}/availability`);
    const availability = page.getByRole('region', { name: 'Breaks and time off', exact: true });
    await availability.getByLabel('Break day').selectOption('1');
    await availability.getByLabel('Break starts', { exact: true }).fill('11:00');
    await availability.getByLabel('Break ends', { exact: true }).fill('11:30');
    await touchTarget(availability.getByRole('button', { name: 'Add weekly break', exact: true }));
    await availability.getByRole('button', { name: 'Add weekly break', exact: true }).tap();
    await expect(availability.getByRole('status')).toContainText('Weekly break added.');
    await expect(visitor.getByRole('button', { name: '11:00', exact: true })).toHaveCount(0);
    await expect(visitor.getByRole('button', { name: '12:40', exact: true })).toBeVisible();
    await availability.getByLabel('Time off starts', { exact: true }).fill('2030-01-07T13:00');
    await availability.getByLabel('Time off ends', { exact: true }).fill('2030-01-07T14:00');
    await availability.getByLabel('Time off note', { exact: true }).fill('Private phone absence');
    await availability.getByRole('button', { name: 'Add time off', exact: true }).tap();
    await expect(availability.getByRole('status')).toContainText('Time off added.');
    await expect(visitor.getByRole('button', { name: '12:40', exact: true })).toHaveCount(0);
    await expect(visitor.getByText('Private phone absence', { exact: true })).toHaveCount(0);
    expect(await shop.client.query(api.appointments.ownerGet, { businessId: shop.businessId, appointmentId })).toEqual(before);
    await page.reload();
    await expect(availability).toContainText('Private phone absence');
    await fitsPhone(page);
    await availability.getByRole('button', { name: 'Remove time off', exact: true }).tap();
    await expect(visitor.getByRole('button', { name: '12:40', exact: true })).toBeVisible();
    await availability.getByRole('button', { name: 'Remove weekly break', exact: true }).tap();
    await expect(visitor.getByRole('button', { name: '11:00', exact: true })).toBeVisible();
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${shop.businessId}/availability`)}`);
    await expect(page).toHaveURL(`/dashboard/${shop.businessId}/availability`);
    await shop.client.mutation(api.capabilities.save, { businessId: shop.businessId, capabilities: { commerce: false, appointments: false, forms: false }, skip: true });
    await shop.client.mutation(api.sites.publish, { businessId: shop.businessId });
    await page.goto(`/dashboard/${shop.businessId}`);
    await expect(overview.getByLabel('Website bookings', { exact: true })).toHaveText('1');
    await overview.getByRole('link', { name: 'All appointment records', exact: true }).tap();
    await expect(page.getByRole('article', { name: 'Appointment for Phone appointment', exact: true })).toContainText('Status: Confirmed');
    await page.goto(`/dashboard/${shop.businessId}/appointments/${appointmentId}`);
    await page.getByRole('button', { name: 'Cancel appointment as owner', exact: true }).tap();
    await expect(page.getByRole('article')).toContainText('Status: Cancelled');
    expect(await shop.client.query(api.appointments.ownerGet, { businessId: shop.businessId, appointmentId })).toMatchObject({ source: 'phone', pricePaise: 45000, startsAt: before.startsAt, status: 'cancelled' });
    const outsider = await outsiderContext.newPage(); await signIn(outsider, 'outsider');
    for (const destination of ['preview', 'availability']) {
      await outsider.goto(`/dashboard/${shop.businessId}/${destination}`);
      await expect(outsider.getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
      await expect(outsider.getByRole('region', { name: 'Draft preview', exact: true })).toHaveCount(0);
      const anonymous = await anonymousContext.newPage();
      await anonymous.goto(`/dashboard/${shop.businessId}/${destination}`);
      await expect(anonymous).toHaveURL(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${shop.businessId}/${destination}`)}`);
      await anonymous.close();
    }
    await page.goto(`/dashboard/${shop.businessId}/availability`);
    await expect(availability).toBeVisible();
    await ownerAccess(shop.identity, false);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
    await expect(availability).toHaveCount(0);
  } finally { await visitorContext.close(); await outsiderContext.close(); await anonymousContext.close(); }
});
