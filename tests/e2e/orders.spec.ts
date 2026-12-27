import { containsText, count, text, visible, privateHref } from './private-assertions';
import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';

const fixtures: Awaited<ReturnType<typeof provisionCapabilityBusiness>>[] = [];
test.afterEach(async () => { for (const owner of fixtures.splice(0)) await ownerAccess(owner, false); });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
async function prepare(page: Page, request: APIRequestContext, hostname: string, role: 'a' | 'b' = 'a') {
  const owner = await provisionCapabilityBusiness(await signIn(page, role)); fixtures.push(owner);
  const businessId = owner.businessId as Id<'businesses'>, client = await directClient(page);
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: true, appointments: false, forms: false } });
  const review = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: review.revision });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Pickup linen shop', description: '', contact: 'Arbitrary contact 1234567890' });
  await client.mutation(api.sites.saveHostname, { businessId, hostname });
  await client.mutation(api.sites.publish, { businessId });
  const site = await client.query(api.sites.getDraft, { businessId });
  const token = await page.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
  const upload = await request.post(`${site.mediaBase}/media/upload?businessId=${businessId}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, data: png });
  expect(upload.status()).toBe(201);
  const product = await client.mutation(api.products.save, { businessId, name: 'Pickup linen', description: 'Published linen details', pricePaise: 120050, photoIds: [(await upload.json()).mediaId], variants: [{ size: 'M', color: 'Blue' }, { size: 'L', color: 'Red', priceOverridePaise: 150025 }] });
  await client.mutation(api.products.review, { businessId, productId: product.productId });
  await client.mutation(api.products.publish, { businessId, productId: product.productId, revision: product.revision });
  for (const variant of product.variants) await client.mutation(api.stock.adjust, { businessId, productId: product.productId, variantId: variant.id, reason: 'opening', quantity: 5, note: 'Original five', operationId: crypto.randomUUID(), expectedRevision: 0 });
  return { owner, businessId, client, product, hostname };
}
async function openPrivate(page: Page, href: string) { try { await page.goto(href); } catch { throw new Error('Could not open private order view.'); } }
async function reloadPrivate(page: Page) { try { await page.reload(); } catch { throw new Error('Could not reload private order view.'); } }

test('phone owner fulfills every accepted line then records cash separately without making sold units available again', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, request, 'pickup-fulfillment.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Collect at the front counter.' });
  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await visitors.newPage();
    await visitor.goto(`http://${shop.hostname}:3000`);
    const product = visitor.getByRole('article', { name: 'Pickup linen', exact: true });
    for (const [label, quantity] of [['M · Blue', '2'], ['L · Red', '1']]) {
      await product.getByLabel('Size and color').selectOption({ label });
      await product.getByLabel('Quantity', { exact: true }).fill(quantity);
      await product.getByRole('button', { name: 'Add to cart' }).click();
    }
    const cart = visitor.getByRole('region', { name: 'Pickup cart', exact: true });
    await cart.getByLabel('Your name').fill('Fulfillment pilot shopper');
    await cart.getByLabel('Phone number').fill('9876543210');
    await cart.getByLabel('Preferred pickup arrangement').fill('Saturday pickup, confirm by phone.');
    await cart.getByRole('button', { name: 'Save pickup request', exact: true }).click();
    const href = await privateHref(visitor.getByRole('link', { name: 'Save your private order link', exact: true }));
    await openPrivate(visitor, new URL(href!, visitor.url()).href);
    await containsText(visitor.locator('main'), 'Acceptance: requested');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/dashboard/${shop.businessId}`);
    const record = page.getByRole('article', { name: 'Order for Fulfillment pilot shopper', exact: true });
    await record.getByRole('button', { name: 'Accept request', exact: true }).click();
    await containsText(record, 'Acceptance: accepted');
    await containsText(visitor.locator('main'), 'Fulfillment: unfulfilled');
    await containsText(visitor.locator('main'), 'Payment: unpaid');
    const saved = (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0];
    const before = await Promise.all(shop.product.variants.map(variant => shop.client.query(api.stock.get, { businessId: shop.businessId, productId: shop.product.productId, variantId: variant.id })));
    expect(before.map(v => [v.allocatedQuantity, v.committedQuantity, v.availableQuantity])).toEqual([[5, 2, 3], [5, 1, 4]]);
    await record.getByRole('button', { name: 'Mark fulfilled', exact: true }).click();
    await containsText(record, 'Fulfillment: fulfilled');
    await containsText(visitor.locator('main'), 'Fulfillment: fulfilled');
    await containsText(visitor.locator('main'), 'Payment: unpaid');
    await containsText(visitor.locator('main'), 'Source: website');
    await text(visitor.getByLabel('Order total', { exact: true }), '₹3,901.25');
    const fulfilled = (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0];
    expect(fulfilled).toMatchObject({ acceptanceStatus: 'accepted', fulfillmentStatus: 'fulfilled', paymentStatus: 'unpaid', source: 'website', fulfilledAt: expect.any(Number), items: saved.items, totalPaise: 390125, submittedAt: saved.submittedAt });
    await Promise.all([shop.client.mutation(api.orders.fulfill, { businessId: shop.businessId, orderId: saved.orderId }), shop.client.mutation(api.orders.fulfill, { businessId: shop.businessId, orderId: saved.orderId })]);
    for (const [i, variant] of shop.product.variants.entries()) {
      const ref = { businessId: shop.businessId, productId: shop.product.productId, variantId: variant.id };
      expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: i === 0 ? 3 : 4, committedQuantity: 0, availableQuantity: i === 0 ? 3 : 4, revision: 3 });
      const movements = await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } });
      expect(movements.page).toHaveLength(3);
      expect(movements.page[0]).toMatchObject({ reason: 'fulfilled_sale', allocatedBefore: 5, allocatedAfter: i === 0 ? 3 : 4, committedBefore: i === 0 ? 2 : 1, committedAfter: 0 });
      expect(movements.page[1]).toMatchObject({ reason: 'accepted_sale', allocatedBefore: 5, allocatedAfter: 5 });
    }
    expect((await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0]).toEqual(fulfilled);
    await reloadPrivate(visitor);
    await containsText(visitor.locator('main'), 'Fulfillment: fulfilled');
    await containsText(visitor.locator('main'), 'Payment: unpaid');
    await text(record.getByLabel('Outstanding amount', { exact: true }), '₹3,901.25');
    await record.getByLabel('External payment method', { exact: true }).selectOption('cash');
    await record.getByLabel('Payment reference', { exact: true }).fill('Pickup counter receipt 17');
    await record.getByLabel('Private receipt note', { exact: true }).fill('Scripted cash collection; no real transfer.');
    await record.getByRole('button', { name: 'Record full external payment', exact: true }).click();
    await containsText(record, 'Payment: paid');
    await containsText(visitor.locator('main'), 'Payment: paid');
    await containsText(visitor.locator('main'), 'Method: Cash');
    await text(visitor.getByLabel('Collected amount', { exact: true }), '₹3,901.25');
    await text(visitor.getByLabel('Outstanding amount', { exact: true }), '₹0.00');
    const paid = (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0];
    expect(paid).toMatchObject({ source: 'website', fulfillmentStatus: 'fulfilled', fulfilledAt: fulfilled.fulfilledAt, paymentStatus: 'paid', collectedPaise: 390125, outstandingPaise: 0,
      receipt: { amountPaise: 390125, currency: 'INR', method: 'cash', recordedAt: expect.any(Number) }, receiptAudit: { reference: 'Pickup counter receipt 17', note: 'Scripted cash collection; no real transfer.' } });
    const receiptCommand = { businessId: shop.businessId, orderId: saved.orderId, amountPaise: 390125, method: 'cash' as const, reference: 'Pickup counter receipt 17', note: 'Scripted cash collection; no real transfer.', operationId: paid.receiptAudit!.operationId };
    await Promise.all([shop.client.mutation(api.orders.recordReceipt, receiptCommand), shop.client.mutation(api.orders.recordReceipt, receiptCommand)]);
    expect((await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0]).toEqual(paid);
    expect(paid.items).toEqual(saved.items);
    expect(paid.submittedAt).toBe(saved.submittedAt);
    await reloadPrivate(visitor);
    await containsText(visitor.locator('main'), 'Payment: paid');
    await containsText(visitor.locator('main'), 'Source: website');
    await containsText(visitor.locator('main'), 'Fulfillment: fulfilled');
    expect((await visitor.locator('main').textContent())?.includes('Scripted cash collection')).toBe(false);
    await visitor.goto(`http://${shop.hostname}:3000`);
    await product.getByLabel('Size and color').selectOption({ label: 'M · Blue' });
    await containsText(product, 'Available online: 3');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    console.info('Scripted order outcome:', JSON.stringify({ reference: paid.reference, source: paid.source, acceptance: paid.acceptanceStatus, fulfillment: paid.fulfillmentStatus,
      payment: paid.paymentStatus, currency: paid.currency, totalPaise: paid.totalPaise, collectedPaise: paid.collectedPaise, outstandingPaise: paid.outstandingPaise, method: paid.receipt?.method }));
  } finally { await visitors.close(); }
});

test('UPI and other receipts never fulfill orders, competing recording cannot duplicate collection, and concurrent handovers preserve other commitments', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, request, 'pickup-receipts.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Pickup counter' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), owners = await browser.newContext();
  const paginationOpts = { numItems: 20, cursor: null };
  try {
    const secondPage = await owners.newPage(); await signIn(secondPage, 'a');
    const second = await directClient(secondPage);
    const items = shop.product.variants.map((variant, i) => ({ productId: shop.product.productId, variantId: variant.id, quantity: 1, expectedUnitPricePaise: i === 0 ? 120050 : 150025 }));
    const requests: { businessId: Id<'businesses'>; orderId: Id<'orders'>; token: string }[] = [];
    for (const shopperName of ['UPI before pickup', 'Other before pickup', 'Rejected collection']) {
      const token = await anonymous.action(api.orderLinks.prepare, {});
      const saved = await anonymous.action(api.orderLinks.submit, { businessId: shop.businessId, hostname: shop.hostname, token, items, shopperName, phone: '9876543210', pickupArrangement: 'Sunday' });
      requests.push({ businessId: shop.businessId, orderId: saved.orderId, token });
    }
    const conversions = () => shop.client.query(api.analytics.conversions, { businessId: shop.businessId, days: 30, throughDay: Math.floor(Date.now() / 86_400_000), workflow: 'orders' });
    expect(await conversions()).toMatchObject({ visible: true, count: 3 });
    const command = { businessId: shop.businessId, orderId: requests[0].orderId, amountPaise: 270075, method: 'upi' as const, reference: 'UPI 123', note: 'Owner-only audit detail', operationId: crypto.randomUUID() };
    await expect(shop.client.mutation(api.orders.recordReceipt, command).then(() => true)).rejects.toThrow(/Accept this request/);
    await expect(shop.client.mutation(api.orders.fulfill, { businessId: shop.businessId, orderId: command.orderId }).then(() => true)).rejects.toThrow(/Accept this request/);
    await shop.client.mutation(api.orders.reject, { businessId: shop.businessId, orderId: requests[2].orderId, reason: 'Cannot supply this request' });
    await expect(shop.client.mutation(api.orders.recordReceipt, { ...command, orderId: requests[2].orderId }).then(() => true)).rejects.toThrow(/Accept this request/);
    await expect(shop.client.mutation(api.orders.fulfill, { businessId: shop.businessId, orderId: requests[2].orderId }).then(() => true)).rejects.toThrow(/Accept this request/);
    expect(await anonymous.query(api.orders.privateView, requests[2])).toMatchObject({ acceptanceStatus: 'rejected', collectedPaise: 0, outstandingPaise: 0, receipt: null });
    for (const saved of requests.slice(0, 2)) await shop.client.mutation(api.orders.accept, { businessId: shop.businessId, orderId: saved.orderId });
    const refs = shop.product.variants.map(variant => ({ businessId: shop.businessId, productId: shop.product.productId, variantId: variant.id }));
    const stockBefore = await Promise.all(refs.map(async ref => ({ balance: await shop.client.query(api.stock.get, ref), history: await shop.client.query(api.stock.history, { ...ref, paginationOpts }) })));
    for (const amountPaise of [0, -1, 1.1, 270074, 270076, Number.MAX_SAFE_INTEGER + 1]) await expect(shop.client.mutation(api.orders.recordReceipt, { ...command, amountPaise }).then(() => true)).rejects.toThrow(/whole INR paise|full outstanding/);
    for (const invalid of [{ reference: 'x'.repeat(121) }, { note: 'x'.repeat(501) }, { operationId: 'bad' }]) await expect(shop.client.mutation(api.orders.recordReceipt, { ...command, ...invalid }).then(() => true)).rejects.toThrow(/valid operation ID/);
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/dashboard/${shop.businessId}`);
    const upi = page.getByRole('article', { name: 'Order for UPI before pickup', exact: true });
    await upi.getByLabel('External payment method', { exact: true }).selectOption('upi');
    await upi.getByLabel('Payment reference', { exact: true }).fill(command.reference);
    await upi.getByLabel('Private receipt note', { exact: true }).fill(command.note);
    await upi.getByRole('button', { name: 'Record full external payment', exact: true }).click();
    await containsText(upi, 'Payment: paid'); await containsText(upi, 'Fulfillment: unfulfilled');
    await containsText(upi, 'Method: UPI'); await containsText(upi, 'Source: website');
    const paidUpi = (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts })).page.find(o => o.orderId === command.orderId)!;
    command.operationId = paidUpi.receiptAudit!.operationId;
    const retries = await Promise.all([shop.client.mutation(api.orders.recordReceipt, { ...command, reference: '  UPI 123  ', note: '  Owner-only audit detail  ' }), second.mutation(api.orders.recordReceipt, command)]);
    expect(retries[0]).toEqual(retries[1]);
    for (const change of [{ method: 'cash' as const }, { amountPaise: 270074 }, { reference: 'Changed reference' }, { note: 'Changed note' }, { orderId: requests[1].orderId }]) await expect(second.mutation(api.orders.recordReceipt, { ...command, ...change }).then(() => true)).rejects.toThrow(/different receipt/);
    await expect(second.mutation(api.orders.recordReceipt, { ...command, operationId: crypto.randomUUID() }).then(() => true)).rejects.toThrow(/already been recorded/);
    const competing = [0, 1].map(() => ({ ...command, orderId: requests[1].orderId, method: 'other' as const, operationId: crypto.randomUUID() }));
    const results = await Promise.allSettled([shop.client.mutation(api.orders.recordReceipt, competing[0]), second.mutation(api.orders.recordReceipt, competing[1])]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1); expect(results.filter(r => r.status === 'rejected')).toHaveLength(1);
    expect(String((results.find(r => r.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(/already been recorded/);
    const other = page.getByRole('article', { name: 'Order for Other before pickup', exact: true });
    await containsText(other, 'Method: Other'); await containsText(other, 'Fulfillment: unfulfilled');
    for (const [i, ref] of refs.entries()) {
      expect(await shop.client.query(api.stock.get, ref)).toEqual(stockBefore[i].balance);
      expect(await shop.client.query(api.stock.history, { ...ref, paginationOpts })).toEqual(stockBefore[i].history);
    }
    const privatePaid = await anonymous.query(api.orders.privateView, requests[0]);
    expect(privatePaid).toMatchObject({ paymentStatus: 'paid', fulfillmentStatus: 'unfulfilled', source: 'website', collectedPaise: 270075, outstandingPaise: 0, receipt: { method: 'upi' } });
    expect(JSON.stringify(privatePaid)).not.toMatch(/actorId|operationId|Owner-only|UPI 123|receiptAudit/);
    expect((await conversions()).count).toBe(3);
    // Saved commitments survive later published edits and removal of an option.
    const changed = await shop.client.mutation(api.products.save, { businessId: shop.businessId, productId: shop.product.productId, revision: shop.product.revision,
      name: 'Changed after collection', description: 'Different published details', pricePaise: 999900, photoIds: shop.product.photoIds,
      variants: [{ id: shop.product.variants[1].id, size: 'XL', color: 'Green' }] });
    await shop.client.mutation(api.products.review, { businessId: shop.businessId, productId: changed.productId });
    await shop.client.mutation(api.products.publish, { businessId: shop.businessId, productId: changed.productId, revision: changed.revision });
    expect((await shop.client.query(api.stock.get, refs[0])).active).toBe(false);
    const fulfillment = { businessId: shop.businessId, orderId: requests[0].orderId };
    const completed = await Promise.all([shop.client.mutation(api.orders.fulfill, fulfillment), second.mutation(api.orders.fulfill, fulfillment)]);
    expect(completed[0]).toEqual(completed[1]);
    for (const ref of refs) expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: 4, committedQuantity: 1, availableQuantity: 3, revision: 4 });
    await expect(shop.client.mutation(api.stock.adjust, { ...refs[1], reason: 'correction', quantity: 0, note: 'Cannot consume another order', operationId: crypto.randomUUID(), expectedRevision: 4 }).then(() => true)).rejects.toThrow(/committed/);
    await Promise.all([shop.client.mutation(api.orders.fulfill, { businessId: shop.businessId, orderId: requests[1].orderId }), second.mutation(api.orders.recordReceipt, command)]);
    await shop.client.mutation(api.orders.accept, { businessId: shop.businessId, orderId: requests[0].orderId });
    for (const ref of refs) {
      expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: 3, committedQuantity: 0, availableQuantity: 3, revision: 5 });
      const history = await shop.client.query(api.stock.history, { ...ref, paginationOpts });
      expect(history.page).toHaveLength(5); expect(history.page.filter(m => m.reason === 'accepted_sale')).toHaveLength(2); expect(history.page.filter(m => m.reason === 'fulfilled_sale')).toHaveLength(2);
    }
    const finalUpi = (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts })).page.find(o => o.orderId === command.orderId)!;
    expect(finalUpi.receipt).toEqual(paidUpi.receipt); expect(finalUpi.receiptAudit).toEqual(paidUpi.receiptAudit); expect(finalUpi.items).toEqual(paidUpi.items);
    expect(finalUpi.submittedAt).toBe(paidUpi.submittedAt); expect(finalUpi.source).toBe('website');
    expect((await conversions()).count).toBe(3);
    const retryToken = await anonymous.action(api.orderLinks.prepare, {});
    const retryOrder = await anonymous.action(api.orderLinks.submit, { businessId: shop.businessId, hostname: shop.hostname, token: retryToken,
      items: [{ productId: shop.product.productId, variantId: refs[1].variantId, quantity: 1, expectedUnitPricePaise: 999900 }], shopperName: 'Concurrent first receipt retry', phone: '9876543210', pickupArrangement: 'Monday' });
    await shop.client.mutation(api.orders.accept, { businessId: shop.businessId, orderId: retryOrder.orderId });
    const sameKey = { ...command, orderId: retryOrder.orderId, amountPaise: 999900, operationId: crypto.randomUUID() };
    const firstReceipts = await Promise.all([shop.client.mutation(api.orders.recordReceipt, sameKey), second.mutation(api.orders.recordReceipt, sameKey)]);
    expect(firstReceipts[0]).toEqual(firstReceipts[1]);
    expect(await anonymous.query(api.orders.privateView, { businessId: shop.businessId, orderId: retryOrder.orderId, token: retryToken })).toMatchObject({ paymentStatus: 'paid', fulfillmentStatus: 'unfulfilled', collectedPaise: 999900, outstandingPaise: 0 });
    expect(await shop.client.query(api.stock.get, refs[1])).toMatchObject({ allocatedQuantity: 3, committedQuantity: 1, availableQuantity: 2, revision: 6 });
    expect((await conversions()).count).toBe(4);
    await page.reload(); await containsText(upi, 'Fulfillment: fulfilled'); await containsText(other, 'Fulfillment: fulfilled');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goto(`/dashboard/${shop.businessId}/analytics`);
    await text(page.getByLabel('Saved order requests', { exact: true }), '4');
  } finally { await owners.close(); }
});

test('mobile phone-only pickup is saved before optional WhatsApp navigation and reloads through its private link without reserving stock', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, request, 'pickup-first.localhost');
  await page.goto(`/dashboard/${shop.businessId}`);
  const settings = page.getByRole('region', { name: 'Pickup request settings', exact: true });
  await visible(settings);
  await settings.getByLabel('Retailer WhatsApp number').fill('+919876543210');
  await settings.getByLabel('Pickup instructions').fill('Collect at the front counter after we confirm.');
  await settings.getByRole('button', { name: 'Save pickup settings' }).click();
  await containsText(settings.getByRole('status'), 'Pickup settings saved.');
  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await visitors.newPage();
    await visitor.goto(`http://${shop.hostname}:3000`);
    const product = visitor.getByRole('article', { name: 'Pickup linen', exact: true });
    await product.getByLabel('Size and color').selectOption({ label: 'M · Blue' });
    await product.getByLabel('Quantity', { exact: true }).fill('3');
    await product.getByRole('button', { name: 'Add to cart' }).click();
    await product.getByLabel('Size and color').selectOption({ label: 'L · Red' });
    await product.getByLabel('Quantity', { exact: true }).fill('1');
    await product.getByRole('button', { name: 'Add to cart' }).click();
    const cart = visitor.getByRole('region', { name: 'Pickup cart', exact: true });
    await cart.getByLabel('Quantity for Pickup linen M Blue', { exact: true }).fill('2');
    await cart.getByRole('button', { name: 'Remove Pickup linen L Red', exact: true }).click();
    await containsText(cart, '₹2,401.00');
    await product.getByRole('button', { name: 'Add to cart' }).click();
    await containsText(cart, '₹3,901.25');
    await cart.getByLabel('Your name').fill('Priya phone shopper');
    await cart.getByLabel('Phone number').fill('9876543210');
    await cart.getByLabel('Preferred pickup arrangement').fill('Tomorrow afternoon, please confirm by phone.');
    await count(cart.getByLabel('Email'), 0);
    await count(visitor.getByRole('link', { name: 'Continue to WhatsApp' }), 0);
    await cart.getByRole('button', { name: 'Save pickup request', exact: true }).click();
    await visible(visitor.getByRole('heading', { name: 'Pickup request saved', exact: true }));
    await visible(visitor.getByText('No stock is reserved. Wait for the retailer to accept and confirm pickup.', { exact: true }));
    // The handoff is deliberately never sent. The owner's persisted record already exists.
    const records = page.getByRole('region', { name: 'Order requests', exact: true });
    await visible(records.getByText('Priya phone shopper', { exact: true }));
    await containsText(records, '₹3,901.25');
    await containsText(records, 'Source: website');
    await containsText(records, 'Acceptance: requested');
    await containsText(records, 'Fulfillment: unfulfilled');
    await containsText(records, 'Payment: unpaid');
    const handoff = await privateHref(visitor.getByRole('link', { name: 'Continue to WhatsApp', exact: true }));
    const destination = new URL(handoff!);
    expect(destination.origin + destination.pathname).toBe('https://wa.me/919876543210');
    expect(destination.searchParams.get('text')).toContain('₹3,901.25');
    expect(destination.searchParams.get('text')).not.toContain('token');
    await visitors.route('https://wa.me/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: 'Prepared handoff intercepted. No message sent.' }));
    const popupReady = visitor.waitForEvent('popup');
    await visitor.getByRole('link', { name: 'Continue to WhatsApp', exact: true }).click();
    const popup = await popupReady;
    await visible(popup.getByText('Prepared handoff intercepted. No message sent.', { exact: true }));
    await popup.close();
    const href = await privateHref(visitor.getByRole('link', { name: 'Save your private order link', exact: true }));
    expect(Boolean(href?.startsWith('/order#'))).toBe(true);
    await visitor.reload();
    await visible(visitor.getByRole('heading', { name: 'Pickup request saved', exact: true }));
    const requestUrls: string[] = []; visitor.on('request', r => requestUrls.push(r.url()));
    await openPrivate(visitor, new URL(href!, visitor.url()).href);
    await visible(visitor.getByRole('heading', { name: 'Your pickup request' }));
    await reloadPrivate(visitor);
    await visible(visitor.getByText('9876543210', { exact: true }));
    await text(visitor.getByLabel('Order total', { exact: true }), '₹3,901.25');
    expect(requestUrls.some(url => url.includes('token=') || url.includes('#'))).toBe(false);
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const variant of shop.product.variants) {
      const ref = { businessId: shop.businessId, productId: shop.product.productId, variantId: variant.id };
      const stock = await shop.client.query(api.stock.get, ref);
      expect(stock).toMatchObject({ allocatedQuantity: 5, committedQuantity: 0, availableQuantity: 5, revision: 1 });
      expect((await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } })).page).toHaveLength(1);
    }
  } finally { await visitors.close(); }
  await page.goto(`/dashboard/${shop.businessId}/analytics`);
  await text(page.getByLabel('Saved order requests', { exact: true }), '1');
});

test('saved snapshots and retry identity survive publication changes; private links are scoped, revocable and owner-reissued', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, request, 'pickup-private.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Original pickup desk' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const token = await anonymous.action(api.orderLinks.prepare, {});
  const args = { businessId: shop.businessId, hostname: shop.hostname, token, items: [{ productId: shop.product.productId, variantId: shop.product.variants[0].id, quantity: 2, expectedUnitPricePaise: 120050 }], shopperName: 'Saved original', phone: '9876543210', pickupArrangement: 'Friday afternoon' };
  const [one, two] = await Promise.all([anonymous.action(api.orderLinks.submit, args), anonymous.action(api.orderLinks.submit, args)]);
  expect(one.orderId).toBe(two.orderId);
  const access = { businessId: shop.businessId, orderId: one.orderId, token };
  const saved = await anonymous.query(api.orders.privateView, access);
  expect(saved?.totalPaise).toBe(240100);
  expect(saved?.businessName).toBe('Pickup linen shop');
  expect(saved?.pickup).toEqual({ method: 'pickup', instructions: 'Original pickup desk', arrangement: 'Friday afternoon' });
  expect(saved?.items[0]).toMatchObject({ name: 'Pickup linen', size: 'M', color: 'Blue', quantity: 2, unitPricePaise: 120050, lineTotalPaise: 240100 });
  expect(JSON.stringify(saved)).not.toMatch(/token|submissionHash|submissionSignature|provisioning|membership|draft/);
  const another = await anonymous.action(api.orderLinks.submit, { ...args, token: await anonymous.action(api.orderLinks.prepare, {}), shopperName: 'Other private shopper', items: args.items.map(i => ({ ...i, quantity: 5 })) });
  expect(await anonymous.query(api.orders.privateView, { ...access, orderId: another.orderId })).toBeNull();
  for (const invalid of [{ ...access, token: '' }, { ...access, token: '0'.repeat(64) }, { ...access, orderId: saved!.reference }, { ...access, businessId: 'invalid' }]) expect(await anonymous.query(api.orders.privateView, invalid)).toBeNull();
  await expect(anonymous.action(api.orderLinks.submit, { ...args, shopperName: 'Changed retry' }).then(() => true)).rejects.toThrow(/already saved with different/);
  const changed = await shop.client.mutation(api.products.save, { businessId: shop.businessId, productId: shop.product.productId, revision: shop.product.revision, name: 'New catalog name', description: 'Changed details', pricePaise: 999900, photoIds: shop.product.photoIds, variants: shop.product.variants.map(v => ({ id: v.id, size: 'Changed ' + v.size, color: v.color })) });
  await shop.client.mutation(api.products.review, { businessId: shop.businessId, productId: changed.productId });
  await shop.client.mutation(api.products.publish, { businessId: shop.businessId, productId: changed.productId, revision: changed.revision });
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919999999999', pickupInstructions: 'New pickup location' });
  expect(await anonymous.query(api.orders.privateView, access)).toEqual(saved);
  expect((await anonymous.action(api.orderLinks.submit, args)).orderId).toBe(one.orderId);
  await expect(anonymous.action(api.orderLinks.submit, { ...args, token: await anonymous.action(api.orderLinks.prepare, {}) }).then(() => true)).rejects.toThrow(/price changed/);
  const paginationOpts = { numItems: 20, cursor: null };
  expect((await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts })).page).toHaveLength(2);
  // Existing private commitments remain viewable when new website commerce is withdrawn.
  await shop.client.mutation(api.capabilities.save, { businessId: shop.businessId, capabilities: { commerce: false, appointments: false, forms: false } });
  const preview = await shop.client.mutation(api.capabilities.preview, { businessId: shop.businessId });
  await shop.client.mutation(api.capabilities.approve, { businessId: shop.businessId, revision: preview.revision });
  await shop.client.mutation(api.sites.publish, { businessId: shop.businessId });
  expect(await anonymous.query(api.orders.privateView, access)).toEqual(saved);
  expect(await anonymous.query(api.orders.storefrontSettings, { businessId: shop.businessId, hostname: shop.hostname })).toBeNull();
  expect((await anonymous.action(api.orderLinks.submit, args)).orderId).toBe(one.orderId);
  await expect(anonymous.action(api.orderLinks.submit, { ...args, items: args.items.map(i => ({ ...i, expectedUnitPricePaise: 999900 })), token: await anonymous.action(api.orderLinks.prepare, {}) }).then(() => true)).rejects.toThrow(/not available through this website/);
  await page.goto(`/dashboard/${shop.businessId}`);
  const record = page.getByRole('article', { name: 'Order for Saved original', exact: true });
  await containsText(record, 'Original pickup desk');
  await containsText(record, 'Pickup linen');
  const visitorContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await visitorContext.newPage();
    const href = `http://${shop.hostname}:3000/order#${new URLSearchParams(access)}`;
    await openPrivate(visitor, href);
    await visible(visitor.getByText('Saved original', { exact: true }));
    await record.getByRole('button', { name: 'Revoke private link' }).click();
    await visible(visitor.getByRole('heading', { name: 'Order link unavailable' }));
    await count(visitor.getByText('9876543210', { exact: true }), 0);
    expect(await anonymous.query(api.orders.privateView, access)).toBeNull();
    await expect(anonymous.action(api.orderLinks.submit, args).then(() => true)).rejects.toThrow(/replacement private link/);
    await record.getByRole('button', { name: 'Reissue private link' }).click();
    const replacement = await privateHref(record.getByRole('link', { name: 'Replacement private order link' }));
    await openPrivate(visitor, new URL(replacement!, 'http://localhost:3000').href);
    await visible(visitor.getByText('Saved original', { exact: true }));
    await reloadPrivate(visitor);
    await text(visitor.getByLabel('Order total', { exact: true }), '₹2,401.00');
    await record.getByRole('button', { name: 'Reissue private link' }).click();
    await visible(visitor.getByRole('heading', { name: 'Order link unavailable' }));
    const secondReplacement = await privateHref(record.getByRole('link', { name: 'Replacement private order link' }));
    expect(Boolean(secondReplacement && secondReplacement !== replacement)).toBe(true);
    await openPrivate(visitor, new URL(secondReplacement!, 'http://localhost:3000').href);
    await visible(visitor.getByText('Saved original', { exact: true }));
    expect(await anonymous.query(api.orders.privateView, access)).toBeNull();
    await page.reload();
    await count(page.getByRole('link', { name: 'Replacement private order link' }), 0);
    await containsText(record, 'Private management link active.');
    // Do not leak private details for an ID/reference-only browser link.
    await openPrivate(visitor, `http://localhost:3000/order#${new URLSearchParams({ businessId: shop.businessId, orderId: one.orderId })}`);
    await visible(visitor.getByRole('heading', { name: 'Order link unavailable' }));
  } finally { await visitorContext.close(); }
  await page.goto(`/dashboard/${shop.businessId}/analytics`);
  await text(page.getByLabel('Saved order requests', { exact: true }), '2');
});

test('order APIs independently enforce active owner access and actual variant references, and reject unpublished or wrong-host requests atomically', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const others = await browser.newContext(), outsiderContext = await browser.newContext();
  try {
    const pageB = await others.newPage(), outsiderPage = await outsiderContext.newPage();
    const a = await prepare(page, request, 'pickup-isolation-a.localhost'), b = await prepare(pageB, request, 'pickup-isolation-b.localhost', 'b');
    await signIn(outsiderPage, 'outsider');
    const outsider = await directClient(outsiderPage), anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const settings = { whatsappPhone: '+919876543210', pickupInstructions: 'Counter pickup' }, paginationOpts = { numItems: 20, cursor: null };
    expect(await anonymous.query(api.orders.storefrontSettings, { businessId: a.businessId, hostname: a.hostname })).toBeNull();
    await expect(anonymous.action(api.orderLinks.submit, { businessId: a.businessId, hostname: a.hostname, token: await anonymous.action(api.orderLinks.prepare, {}), items: [{ productId: a.product.productId, variantId: a.product.variants[0].id, quantity: 1, expectedUnitPricePaise: 120050 }], shopperName: 'No inferred contact destination', phone: '9876543210', pickupArrangement: 'Saturday' }).then(() => true)).rejects.toThrow(/not available through this website/);
    await expect(a.client.mutation(api.orders.saveSettings, { businessId: a.businessId, ...settings, whatsappPhone: 'Call 9876543210' }).then(() => true)).rejects.toThrow(/international WhatsApp/);
    await a.client.mutation(api.orders.saveSettings, { businessId: a.businessId, ...settings });
    await b.client.mutation(api.orders.saveSettings, { businessId: b.businessId, ...settings });
    const token = await anonymous.action(api.orderLinks.prepare, {});
    const args = { businessId: a.businessId, hostname: a.hostname, token, items: [{ productId: a.product.productId, variantId: a.product.variants[0].id, quantity: 1, expectedUnitPricePaise: 120050 }], shopperName: 'Isolated order', phone: '9876543210', pickupArrangement: 'Saturday morning' };
    const order = await anonymous.action(api.orderLinks.submit, args);
    const receipt = { orderId: order.orderId, amountPaise: 120050, method: 'cash' as const, reference: '', note: '', operationId: crypto.randomUUID() };
    for (const [client, businessId] of [[anonymous, a.businessId], [outsider, a.businessId], [b.client, a.businessId], [a.client, b.businessId]] as const) {
      await expect(client.query(api.orders.getSettings, { businessId }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.query(api.orders.ownerList, { businessId, paginationOpts }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.mutation(api.orders.saveSettings, { businessId, ...settings }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.mutation(api.orders.accept, { businessId, orderId: order.orderId }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.mutation(api.orders.reject, { businessId, orderId: order.orderId, reason: 'Foreign attempt' }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.mutation(api.orders.fulfill, { businessId, orderId: order.orderId }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.mutation(api.orders.recordReceipt, { businessId, ...receipt }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.mutation(api.orders.revokeLink, { businessId, orderId: order.orderId }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.action(api.orderLinks.reissue, { businessId, orderId: order.orderId }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
    }
    await expect(b.client.mutation(api.orders.accept, { businessId: b.businessId, orderId: order.orderId }).then(() => true)).rejects.toThrow(/Order unavailable/);
    await expect(b.client.mutation(api.orders.reject, { businessId: b.businessId, orderId: order.orderId, reason: 'Foreign record' }).then(() => true)).rejects.toThrow(/Order unavailable/);
    await expect(b.client.mutation(api.orders.fulfill, { businessId: b.businessId, orderId: order.orderId }).then(() => true)).rejects.toThrow(/Order unavailable/);
    await expect(b.client.mutation(api.orders.recordReceipt, { businessId: b.businessId, ...receipt }).then(() => true)).rejects.toThrow(/Order unavailable/);
    await expect(b.client.mutation(api.orders.revokeLink, { businessId: b.businessId, orderId: order.orderId }).then(() => true)).rejects.toThrow(/Order unavailable/);
    await expect(b.client.action(api.orderLinks.reissue, { businessId: b.businessId, orderId: order.orderId }).then(() => true)).rejects.toThrow(/Order unavailable/);
    expect(await anonymous.query(api.orders.privateView, { businessId: b.businessId, orderId: order.orderId, token })).toBeNull();
    await expect(anonymous.mutation(api.orderAdjustments.requestCancellation, { businessId: b.businessId, orderId: order.orderId, token, reason: 'Wrong business' }).then(() => true)).rejects.toThrow(/link unavailable/);
    const hidden = await a.client.mutation(api.products.save, { businessId: a.businessId, name: 'Hidden draft', description: '', variants: [{ size: 'Secret', color: 'Hidden' }] });
    const rejected = [
      { ...args, hostname: b.hostname }, { ...args, hostname: 'unknown.localhost' },
      { ...args, items: [{ ...args.items[0], productId: b.product.productId }] },
      { ...args, items: [{ ...args.items[0], variantId: b.product.variants[0].id }] },
      { ...args, items: [args.items[0], { ...args.items[0], productId: b.product.productId, variantId: b.product.variants[1].id }] },
      { ...args, items: [{ ...args.items[0], variantId: hidden.variants[0].id }] },
      { ...args, items: [{ ...args.items[0], productId: hidden.productId, variantId: hidden.variants[0].id }] },
      { ...args, items: [{ ...args.items[0], quantity: 6 }] }, { ...args, items: [{ ...args.items[0], quantity: 0 }] },
      { ...args, items: [{ ...args.items[0], quantity: 1.5 }] }, { ...args, items: [{ ...args.items[0], expectedUnitPricePaise: 1 }] },
      { ...args, items: [args.items[0], args.items[0]] }, { ...args, items: [] }, { ...args, phone: '' },
    ];
    for (const bad of rejected) {
      const newToken = await anonymous.action(api.orderLinks.prepare, {});
      await expect(anonymous.action(api.orderLinks.submit, { ...bad, token: newToken }).then(() => true)).rejects.toThrow();
    }
    expect((await a.client.query(api.orders.ownerList, { businessId: a.businessId, paginationOpts })).page).toHaveLength(1);
    const stock = await a.client.query(api.stock.get, { businessId: a.businessId, productId: a.product.productId, variantId: a.product.variants[0].id });
    expect(stock).toMatchObject({ allocatedQuantity: 5, committedQuantity: 0, availableQuantity: 5, revision: 1 });
    await a.client.mutation(api.orders.accept, { businessId: a.businessId, orderId: order.orderId });
    expect((await anonymous.query(api.orders.privateView, { businessId: a.businessId, orderId: order.orderId, token }))?.acceptanceStatus).toBe('accepted');
    await a.client.mutation(api.orders.fulfill, { businessId: a.businessId, orderId: order.orderId });
    await a.client.mutation(api.orders.recordReceipt, { businessId: a.businessId, ...receipt });
    const paidOrder = (await a.client.query(api.orders.ownerList, { businessId: a.businessId, paginationOpts })).page[0];
    const returnCommand = { businessId: a.businessId, orderId: order.orderId, reason: 'Owner full return', operationId: crypto.randomUUID() };
    const restockCommand = { businessId: a.businessId, orderId: order.orderId, note: 'Sellable full return', operationId: crypto.randomUUID() };
    const refundApproval = { ...returnCommand, receiptId: paidOrder.receiptAudit!.receiptId, amountPaise: 120050, operationId: crypto.randomUUID() };
    const refundCommand = { businessId: a.businessId, ...receipt, operationId: crypto.randomUUID() };
    await a.client.mutation(api.orderAdjustments.approveReturn, returnCommand);
    await a.client.mutation(api.orderAdjustments.approveRefund, refundApproval);
    await a.client.mutation(api.orderAdjustments.recordRefund, refundCommand);
    await a.client.mutation(api.orderAdjustments.restockReturn, restockCommand);
    async function deniedAdjustments(client: ConvexHttpClient, businessId: Id<'businesses'>, pattern: RegExp) {
      for (const action of [
        () => client.mutation(api.orderAdjustments.resolveCancellation, { ...returnCommand, businessId, decision: 'confirm' }),
        () => client.mutation(api.orderAdjustments.approveReturn, { ...returnCommand, businessId }),
        () => client.mutation(api.orderAdjustments.restockReturn, { ...restockCommand, businessId }),
        () => client.mutation(api.orderAdjustments.disposeUnsellableReturn, { ...restockCommand, businessId }),
        () => client.mutation(api.orderAdjustments.classifyReturn, { ...restockCommand, businessId, lines: [{ variantId: a.product.variants[0].id, sellableQuantity: 0 }] }),
        () => client.query(api.orderAdjustments.orderRefundHistory, { businessId, orderId: order.orderId, paginationOpts }),
        () => client.query(api.orderAdjustments.refundApprovalHistory, { businessId, orderId: order.orderId, paginationOpts }),
        () => client.query(api.orderAdjustments.returnHistory, { businessId, orderId: order.orderId, paginationOpts }),
        () => client.query(api.orderAdjustments.moneyReviewHistory, { businessId, orderId: order.orderId, paginationOpts }),
        () => client.mutation(api.orderAdjustments.completeMoneyReview, { businessId, orderId: order.orderId, receiptId: refundApproval.receiptId, reviewVersion: 'No owner authority', reason: 'Foreign financial decision', operationId: crypto.randomUUID() }),
        () => client.mutation(api.orderAdjustments.approveRefund, { ...refundApproval, businessId }),
        () => client.mutation(api.orderAdjustments.recordRefund, { ...refundCommand, businessId }),
      ]) await expect(action().then(() => true)).rejects.toThrow(pattern);
    }
    for (const [client, businessId] of [[anonymous, a.businessId], [outsider, a.businessId], [b.client, a.businessId], [a.client, b.businessId]] as const) {
      await deniedAdjustments(client, businessId, /Sign in again|unavailable/);
      await expect(client.query(api.orderAdjustments.refundHistory, { businessId, paginationOpts }).then(() => true)).rejects.toThrow(/Sign in again|unavailable/);
    }
    await deniedAdjustments(b.client, b.businessId, /Order unavailable/);
    expect((await b.client.query(api.orderAdjustments.refundHistory, { businessId: b.businessId, paginationOpts })).page).toHaveLength(0);
    await ownerAccess(a.owner, false);
    await deniedAdjustments(a.client, a.businessId, /unavailable/);
    await expect(a.client.query(api.orderAdjustments.refundHistory, { businessId: a.businessId, paginationOpts }).then(() => true)).rejects.toThrow(/unavailable/);
    await expect(a.client.mutation(api.orders.fulfill, { businessId: a.businessId, orderId: order.orderId }).then(() => true)).rejects.toThrow(/unavailable/);
    await expect(a.client.mutation(api.orders.recordReceipt, { businessId: a.businessId, ...receipt }).then(() => true)).rejects.toThrow(/unavailable/);
    for (const operation of [() => a.client.mutation(api.orders.accept, { businessId: a.businessId, orderId: order.orderId }), () => a.client.mutation(api.orders.reject, { businessId: a.businessId, orderId: order.orderId, reason: 'Revoked attempt' }), () => a.client.query(api.orders.ownerList, { businessId: a.businessId, paginationOpts }), () => a.client.query(api.orders.getSettings, { businessId: a.businessId }), () => a.client.mutation(api.orders.saveSettings, { businessId: a.businessId, ...settings }), () => a.client.mutation(api.orders.revokeLink, { businessId: a.businessId, orderId: order.orderId }), () => a.client.action(api.orderLinks.reissue, { businessId: a.businessId, orderId: order.orderId }).then(() => true)]) await expect(operation().then(() => true)).rejects.toThrow(/unavailable/);
    expect(Boolean(await anonymous.query(api.orders.privateView, { businessId: a.businessId, orderId: order.orderId, token }))).toBe(true);
  } finally { await others.close(); await outsiderContext.close(); }
});

test('owner acceptance commits every saved line once and private links retain accepted commercial snapshots and protected quantities', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, request, 'pickup-accept.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Original pickup desk' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const token = await anonymous.action(api.orderLinks.prepare, {});
  const saved = await anonymous.action(api.orderLinks.submit, { businessId: shop.businessId, hostname: shop.hostname, token,
    items: shop.product.variants.map((v, i) => ({ productId: shop.product.productId, variantId: v.id, quantity: i === 0 ? 2 : 1, expectedUnitPricePaise: i === 0 ? 120050 : 150025 })),
    shopperName: 'Accepted shopper', phone: '9876543210', pickupArrangement: 'Friday afternoon' });
  const access = { businessId: shop.businessId, orderId: saved.orderId, token };
  const original = await anonymous.query(api.orders.privateView, access);
  expect((await shop.client.query(api.analytics.conversions, { businessId: shop.businessId, days: 30, throughDay: Math.floor(Date.now() / 86_400_000), workflow: 'orders' })).count).toBe(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/dashboard/${shop.businessId}`);
  const record = page.getByRole('article', { name: 'Order for Accepted shopper', exact: true });
  await record.getByRole('button', { name: 'Accept request', exact: true }).click({ timeout: 10_000 });
  await containsText(record, 'Acceptance: accepted');
  await containsText(record.getByRole('status', { name: 'Order action result', exact: true }), 'Request accepted. All requested units are committed.');
  await count(record.getByRole('button', { name: 'Accept request', exact: true }), 0);
  const accepted = await anonymous.query(api.orders.privateView, access);
  expect(accepted).toMatchObject({ acceptanceStatus: 'accepted', fulfillmentStatus: 'unfulfilled', paymentStatus: 'unpaid', source: 'website', totalPaise: 390125 });
  expect(accepted?.acceptedAt).toEqual(expect.any(Number));
  expect(accepted?.submittedAt).toBe(original?.submittedAt);
  expect(JSON.stringify(accepted)).not.toMatch(/acceptedBy|rejectedBy|tokenHash|submissionHash|submissionSignature/);
  await Promise.all([shop.client.mutation(api.orders.accept, { businessId: shop.businessId, orderId: saved.orderId }), shop.client.mutation(api.orders.accept, { businessId: shop.businessId, orderId: saved.orderId })]);
  expect(await anonymous.query(api.orders.privateView, access)).toEqual(accepted);
  for (const [i, variant] of shop.product.variants.entries()) {
    const ref = { businessId: shop.businessId, productId: shop.product.productId, variantId: variant.id };
    const balance = await shop.client.query(api.stock.get, ref);
    expect(balance).toMatchObject({ allocatedQuantity: 5, committedQuantity: i === 0 ? 2 : 1, availableQuantity: i === 0 ? 3 : 4, revision: 2 });
    const history = await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } });
    expect(history.page).toHaveLength(2);
    expect(history.page[0]).toMatchObject({ reason: 'accepted_sale', quantity: i === 0 ? 2 : 1, allocatedBefore: 5, allocatedAfter: 5, committedBefore: 0, committedAfter: i === 0 ? 2 : 1, revision: 2 });
    for (const adjustment of [{ reason: 'correction' as const, quantity: 0 }, { reason: 'damage' as const, quantity: 5 }]) {
      await expect(shop.client.mutation(api.stock.adjust, { ...ref, ...adjustment, expectedRevision: 2, operationId: crypto.randomUUID(), note: 'Cannot consume accepted units' }).then(() => true)).rejects.toThrow(/committed/);
    }
    expect(await shop.client.query(api.stock.get, ref)).toEqual(balance);
    expect((await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } })).page).toEqual(history.page);
  }
  await page.goto(`/dashboard/${shop.businessId}/products`);
  await page.getByRole('button', { name: 'Update stock: Pickup linen', exact: true }).click();
  const stockPanel = page.getByRole('region', { name: 'Online stock allocation', exact: true });
  await stockPanel.getByLabel('Stock variant', { exact: true }).selectOption(shop.product.variants[0].id);
  await containsText(stockPanel, 'Committed to accepted orders: 2');
  await containsText(stockPanel.getByRole('list', { name: 'Stock movement history', exact: true }), 'Accepted sale');
  await stockPanel.getByLabel('Adjustment reason', { exact: true }).selectOption('correction');
  await stockPanel.getByLabel('Quantity', { exact: true }).fill('1');
  await stockPanel.getByLabel('Reason note', { exact: true }).fill('Cannot consume accepted units');
  await stockPanel.getByRole('button', { name: 'Record adjustment', exact: true }).click();
  await containsText(stockPanel.getByRole('status'), 'Allocation cannot be less than stock already committed to accepted orders.');
  await containsText(stockPanel, 'Available online: 3');
  const changed = await shop.client.mutation(api.products.save, { businessId: shop.businessId, productId: shop.product.productId, revision: shop.product.revision,
    name: 'Changed after acceptance', description: 'Changed description', pricePaise: 999900, photoIds: shop.product.photoIds,
    variants: shop.product.variants.map(v => ({ id: v.id, size: 'Changed ' + v.size, color: v.color })) });
  await shop.client.mutation(api.products.review, { businessId: shop.businessId, productId: changed.productId });
  await shop.client.mutation(api.products.publish, { businessId: shop.businessId, productId: changed.productId, revision: changed.revision });
  await expect(shop.client.mutation(api.orders.reject, { businessId: shop.businessId, orderId: saved.orderId, reason: 'Cannot reject accepted orders' }).then(() => true)).rejects.toThrow(/accepted/);
  expect((await anonymous.query(api.orders.privateView, access))?.items).toEqual(original?.items);
  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await visitors.newPage();
    await openPrivate(visitor, `http://${shop.hostname}:3000/order#${new URLSearchParams(access)}`);
    await containsText(visitor.locator('main'), 'Acceptance: accepted');
    await containsText(visitor.locator('main'), 'Your request is accepted. The requested units are committed. Arrange pickup with the retailer.');
    await count(visitor.getByText('No stock is reserved. Wait for the retailer to accept and confirm pickup.', { exact: true }), 0);
    await containsText(visitor.locator('main'), 'Pickup linen · M · Blue × 2');
    await text(visitor.getByLabel('Order total', { exact: true }), '₹3,901.25');
    await reloadPrivate(visitor);
    await containsText(visitor.locator('main'), 'Acceptance: accepted');
    await visitor.goto(`http://${shop.hostname}:3000`);
    const published = visitor.getByRole('article', { name: 'Changed after acceptance', exact: true });
    await published.getByLabel('Size and color').selectOption(shop.product.variants[0].id);
    await containsText(published, 'Available online: 3');
  } finally { await visitors.close(); }
  await page.goto(`/dashboard/${shop.businessId}/analytics`);
  await text(page.getByLabel('Saved order requests', { exact: true }), '1');
});

test('concurrent owner sessions compete for the last units without partial acceptance and explicitly reject the remaining request', async ({ page, browser, request }) => {
  test.setTimeout(180_000);
  const shop = await prepare(page, request, 'pickup-last-units.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Counter pickup' });
  const refs = shop.product.variants.map(v => ({ businessId: shop.businessId, productId: shop.product.productId, variantId: v.id }));
  for (const ref of refs) await shop.client.mutation(api.stock.adjust, { ...ref, reason: 'correction', quantity: 1, note: 'One final unit of each variant', expectedRevision: 1, operationId: crypto.randomUUID() });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const requests = [];
  for (const shopperName of ['First last-unit shopper', 'Second last-unit shopper']) {
    const token = await anonymous.action(api.orderLinks.prepare, {});
    const saved = await anonymous.action(api.orderLinks.submit, { businessId: shop.businessId, hostname: shop.hostname, token,
      items: shop.product.variants.map((v, i) => ({ productId: shop.product.productId, variantId: v.id, quantity: 1, expectedUnitPricePaise: i === 0 ? 120050 : 150025 })),
      shopperName, phone: '9876543210', pickupArrangement: 'Saturday afternoon' });
    requests.push({ businessId: shop.businessId, orderId: saved.orderId, token, shopperName });
  }
  for (const ref of refs) expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: 1, committedQuantity: 0, availableQuantity: 1, revision: 2 });
  const otherOwner = await browser.newContext(), visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const otherPage = await otherOwner.newPage(); await signIn(otherPage, 'a');
    const concurrentClient = await directClient(otherPage);
    const outcomes = await Promise.allSettled(requests.map((saved, i) => (i === 0 ? shop.client : concurrentClient).mutation(api.orders.accept, { businessId: saved.businessId, orderId: saved.orderId })));
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter(result => result.status === 'rejected')).toHaveLength(1);
    const loserIndex = outcomes.findIndex(result => result.status === 'rejected'), winnerIndex = 1 - loserIndex;
    expect(String((outcomes[loserIndex] as PromiseRejectedResult).reason)).toMatch(/Not enough online stock/);
    const loser = requests[loserIndex], winner = requests[winnerIndex];
    expect((await anonymous.query(api.orders.privateView, { businessId: winner.businessId, orderId: winner.orderId, token: winner.token }))?.acceptanceStatus).toBe('accepted');
    expect((await anonymous.query(api.orders.privateView, { businessId: loser.businessId, orderId: loser.orderId, token: loser.token }))?.acceptanceStatus).toBe('requested');
    for (const ref of refs) {
      expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: 1, committedQuantity: 1, availableQuantity: 0, revision: 3 });
      const history = await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } });
      expect(history.page).toHaveLength(3);
      expect(history.page.filter(m => m.reason === 'accepted_sale')).toHaveLength(1);
    }
    // Leave the first saved line available but the later line unavailable. A
    // failed acceptance must not claim even that available first line.
    const first = [...refs].sort((a, b) => a.variantId.localeCompare(b.variantId))[0];
    await shop.client.mutation(api.stock.adjust, { ...first, reason: 'restock', quantity: 2, note: 'Only the first line is available again', expectedRevision: 3, operationId: crypto.randomUUID() });
    const before = await Promise.all(refs.map(async ref => ({ balance: await shop.client.query(api.stock.get, ref), history: await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } }) })));
    const visitor = await visitors.newPage();
    await openPrivate(visitor, `http://${shop.hostname}:3000/order#${new URLSearchParams({ businessId: loser.businessId, orderId: loser.orderId, token: loser.token })}`);
    await containsText(visitor.locator('main'), 'Acceptance: requested');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/dashboard/${shop.businessId}`);
    const record = page.getByRole('article', { name: `Order for ${loser.shopperName}`, exact: true });
    await record.getByRole('button', { name: 'Accept request', exact: true }).click();
    await containsText(record.getByRole('status', { name: 'Order action result', exact: true }), 'Not enough online stock');
    await containsText(record, 'Acceptance: requested');
    for (const reason of ['', ' '.repeat(4), 'x'.repeat(501)]) await expect(shop.client.mutation(api.orders.reject, { businessId: shop.businessId, orderId: loser.orderId, reason }).then(() => true)).rejects.toThrow(/1–500/);
    const reason = 'Only one remained. Please contact us for another option.';
    await record.getByLabel('Reason shown to shopper', { exact: true }).fill(reason);
    await record.getByRole('button', { name: 'Reject request', exact: true }).click();
    await containsText(record, 'Acceptance: rejected');
    await containsText(visitor.locator('main'), 'Acceptance: rejected');
    await containsText(visitor.locator('main'), reason);
    await containsText(visitor.locator('main'), 'No units were committed.');
    await count(record.getByRole('button', { name: 'Accept request', exact: true }), 0);
    const rejected = await anonymous.query(api.orders.privateView, { businessId: loser.businessId, orderId: loser.orderId, token: loser.token });
    expect(rejected).toMatchObject({ acceptanceStatus: 'rejected', rejectionReason: reason, rejectedAt: expect.any(Number), fulfillmentStatus: 'unfulfilled', paymentStatus: 'unpaid' });
    await Promise.all([shop.client.mutation(api.orders.reject, { businessId: shop.businessId, orderId: loser.orderId, reason: `  ${reason}  ` }), concurrentClient.mutation(api.orders.reject, { businessId: shop.businessId, orderId: loser.orderId, reason })]);
    expect(await anonymous.query(api.orders.privateView, { businessId: loser.businessId, orderId: loser.orderId, token: loser.token })).toEqual(rejected);
    await expect(shop.client.mutation(api.orders.reject, { businessId: shop.businessId, orderId: loser.orderId, reason: 'Different reason' }).then(() => true)).rejects.toThrow(/different reason/);
    await expect(shop.client.mutation(api.orders.accept, { businessId: shop.businessId, orderId: loser.orderId }).then(() => true)).rejects.toThrow(/rejected/);
    await reloadPrivate(visitor);
    await containsText(visitor.locator('main'), 'Acceptance: rejected');
    for (const [i, ref] of refs.entries()) {
      expect(await shop.client.query(api.stock.get, ref)).toEqual(before[i].balance);
      expect(await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } })).toEqual(before[i].history);
    }
    // Concurrent first acceptance of the same new request is also idempotent.
    const retryToken = await anonymous.action(api.orderLinks.prepare, {});
    const index = shop.product.variants.findIndex(v => v.id === first.variantId);
    const retryOrder = await anonymous.action(api.orderLinks.submit, { businessId: shop.businessId, hostname: shop.hostname, token: retryToken,
      items: [{ productId: first.productId, variantId: first.variantId, quantity: 1, expectedUnitPricePaise: index === 0 ? 120050 : 150025 }], shopperName: 'Concurrent same-order retry', phone: '9876543210', pickupArrangement: 'Sunday' });
    const retryResults = await Promise.all([shop.client.mutation(api.orders.accept, { businessId: shop.businessId, orderId: retryOrder.orderId }), concurrentClient.mutation(api.orders.accept, { businessId: shop.businessId, orderId: retryOrder.orderId })]);
    expect(retryResults[0]).toEqual(retryResults[1]);
    expect(await shop.client.query(api.stock.get, first)).toMatchObject({ allocatedQuantity: 3, committedQuantity: 2, availableQuantity: 1, revision: 5 });
    expect((await shop.client.query(api.stock.history, { ...first, paginationOpts: { numItems: 20, cursor: null } })).page.filter(m => m.reason === 'accepted_sale')).toHaveLength(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await otherOwner.close(); await visitors.close(); }
});

test('real acceptance invalidates reviewed imports and reimport preserves accepted commitments and commercial snapshots', async ({ page, browser, request }) => {
  test.setTimeout(180_000);
  const shop = await prepare(page, request, 'pickup-import-protection.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Original pickup desk' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), variantId = shop.product.variants[0].id;
  const token = await anonymous.action(api.orderLinks.prepare, {});
  const order = await anonymous.action(api.orderLinks.submit, { businessId: shop.businessId, hostname: shop.hostname, token,
    items: [{ productId: shop.product.productId, variantId, quantity: 2, expectedUnitPricePaise: 120050 }], shopperName: 'Accepted before reimport', phone: '9876543210', pickupArrangement: 'Friday afternoon' });
  const access = { businessId: shop.businessId, orderId: order.orderId, token }, ref = { businessId: shop.businessId, productId: shop.product.productId, variantId };
  const csv = (total: number) => `product_key,variant_key,name,size,color,shared_price,online_total,product_id,variant_id\naccepted-linen,blue,Imported new name,XL,Green,9999,${total},${shop.product.productId},${variantId}`;
  const mapping = { product_key: 0, variant_key: 1, name: 2, size: 3, color: 4, shared_price: 5, online_total: 6, product_id: 7, variant_id: 8 };
  const preview = (total: number) => shop.client.mutation(api.assortmentImports.preview, { businessId: shop.businessId, csv: csv(total), mapping });
  const apply = (importId: Id<'assortmentImports'>) => shop.client.mutation(api.assortmentImports.apply, { businessId: shop.businessId, importId, decisions: [{ row: 2, action: 'apply', stockReviewed: true }] });
  const stale = await preview(3);
  await page.goto(`/dashboard/${shop.businessId}/products/import?preview=${stale}`);
  await page.getByLabel('Decision for row 2', { exact: true }).selectOption('apply');
  await page.getByLabel('Review online total for row 2', { exact: true }).check();
  const otherOwner = await browser.newContext();
  try {
    const otherPage = await otherOwner.newPage(); await signIn(otherPage, 'a');
    await otherPage.goto(`/dashboard/${shop.businessId}`);
    await otherPage.getByRole('article', { name: 'Order for Accepted before reimport', exact: true }).getByRole('button', { name: 'Accept request', exact: true }).click();
    await containsText(otherPage.getByRole('article', { name: 'Order for Accepted before reimport', exact: true }), 'Acceptance: accepted');
    const accepted = await anonymous.query(api.orders.privateView, access);
    expect(accepted).toMatchObject({ acceptanceStatus: 'accepted', totalPaise: 240100 });
    const balance = await shop.client.query(api.stock.get, ref), productBefore = await shop.client.query(api.products.get, { businessId: shop.businessId, productId: shop.product.productId });
    const history = await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } });
    await containsText(page.getByRole('alert').filter({ hasText: 'Catalog or stock changed.' }), 'Catalog or stock changed. Refresh preview');
    await expect(apply(stale)).rejects.toThrow(/changed.*Refresh preview/);
    expect(await shop.client.query(api.stock.get, ref)).toEqual(balance);
    expect(await shop.client.query(api.products.get, { businessId: shop.businessId, productId: shop.product.productId })).toEqual(productBefore);
    expect(await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } })).toEqual(history);
    const belowCommitments = await preview(1);
    const invalid = await shop.client.query(api.assortmentImports.get, { businessId: shop.businessId, importId: belowCommitments });
    expect(invalid.rows[0]).toMatchObject({ kind: 'invalid', reason: 'Online total cannot be below stock committed to accepted orders.' });
    await page.goto(`/dashboard/${shop.businessId}/products/import?preview=${belowCommitments}`);
    await containsText(page.getByRole('region', { name: 'Import row 2', exact: true }), 'Online total cannot be below stock committed to accepted orders.');
    await expect(apply(belowCommitments)).rejects.toThrow(/permitted action/);
    expect(await shop.client.query(api.stock.get, ref)).toEqual(balance);
    const permitted = await preview(3);
    await page.goto(`/dashboard/${shop.businessId}/products/import?preview=${permitted}`);
    const row = page.getByRole('region', { name: 'Import row 2', exact: true });
    await containsText(row, 'committed: 2; resulting available: 1');
    await page.getByLabel('Decision for row 2', { exact: true }).selectOption('apply');
    await page.getByLabel('Review online total for row 2', { exact: true }).check();
    await page.getByRole('button', { name: 'Apply reviewed changes', exact: true }).click();
    await containsText(page.getByRole('status'), 'Import applied: 1 rows applied, 0 skipped.');
    expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: 3, committedQuantity: 2, availableQuantity: 1, revision: 3 });
    const afterApply = await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } });
    expect(afterApply.page).toHaveLength(3);
    expect(afterApply.page[0]).toMatchObject({ reason: 'correction', allocatedBefore: 5, allocatedAfter: 3, committedBefore: 2, committedAfter: 2 });
    await Promise.all([apply(permitted), apply(permitted)]);
    expect(await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } })).toEqual(afterApply);
    const reimport = await preview(3);
    expect((await shop.client.query(api.assortmentImports.get, { businessId: shop.businessId, importId: reimport })).rows[0]).toMatchObject({ kind: 'match', productId: shop.product.productId, variantId });
    await apply(reimport);
    expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: 3, committedQuantity: 2, availableQuantity: 1, revision: 4 });
    expect((await shop.client.query(api.products.list, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page).toHaveLength(1);
    const imported = await shop.client.query(api.products.get, { businessId: shop.businessId, productId: shop.product.productId });
    expect(imported.variants.map(v => v.id)).toEqual(productBefore.variants.map(v => v.id));
    expect(imported.photoIds).toEqual(productBefore.photoIds);
    await shop.client.mutation(api.products.review, { businessId: shop.businessId, productId: imported.productId });
    await shop.client.mutation(api.products.publish, { businessId: shop.businessId, productId: imported.productId, revision: imported.revision });
    await shop.client.mutation(api.orders.accept, { businessId: shop.businessId, orderId: order.orderId });
    expect(await anonymous.query(api.orders.privateView, access)).toEqual(accepted);
    const movements = await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } });
    expect(movements.page).toHaveLength(4);
    expect(movements.page.filter(m => m.reason === 'accepted_sale')).toHaveLength(1);
    const visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const visitor = await visitors.newPage();
      await openPrivate(visitor, `http://${shop.hostname}:3000/order#${new URLSearchParams(access)}`);
      await containsText(visitor.locator('main'), 'Acceptance: accepted');
      await containsText(visitor.locator('main'), 'Pickup linen · M · Blue × 2');
      await text(visitor.getByLabel('Order total', { exact: true }), '₹2,401.00');
      await visitor.goto(`http://${shop.hostname}:3000`);
      const published = visitor.getByRole('article', { name: 'Imported new name', exact: true });
      await published.getByLabel('Size and color').selectOption(variantId);
      await containsText(published, 'Available online: 1');
    } finally { await visitors.close(); }
  } finally { await otherOwner.close(); }
});


test('private cancellation request is owner reviewed and releases accepted commitments only once', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, request, 'pickup-cancellation.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Counter pickup' });
  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await visitors.newPage();
    await visitor.goto(`http://${shop.hostname}:3000`);
    const product = visitor.getByRole('article', { name: 'Pickup linen', exact: true });
    await product.getByLabel('Size and color').selectOption({ label: 'M · Blue' });
    await product.getByLabel('Quantity', { exact: true }).fill('2');
    await product.getByRole('button', { name: 'Add to cart' }).click();
    const cart = visitor.getByRole('region', { name: 'Pickup cart', exact: true });
    await cart.getByLabel('Your name').fill('Cancellation shopper');
    await cart.getByLabel('Phone number').fill('9876543210');
    await cart.getByLabel('Preferred pickup arrangement').fill('Saturday');
    await cart.getByRole('button', { name: 'Save pickup request', exact: true }).click();
    const href = await privateHref(visitor.getByRole('link', { name: 'Save your private order link', exact: true }));
    await openPrivate(visitor, new URL(href!, visitor.url()).href);
    const saved = (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0];
    await shop.client.mutation(api.orders.accept, { businessId: shop.businessId, orderId: saved.orderId });
    await visitor.getByLabel('Cancellation reason', { exact: true }).fill('Plans changed');
    await visitor.getByRole('button', { name: 'Request cancellation', exact: true }).click();
    await containsText(visitor.locator('main'), 'Cancellation: requested');
    const ref = { businessId: shop.businessId, productId: shop.product.productId, variantId: shop.product.variants[0].id };
    expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: 5, committedQuantity: 2, availableQuantity: 3 });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/dashboard/${shop.businessId}`);
    const record = page.getByRole('article', { name: 'Order for Cancellation shopper', exact: true });
    await containsText(record, 'Plans changed');
    await record.getByLabel('Cancellation resolution', { exact: true }).fill('Confirmed before handover');
    await record.getByRole('button', { name: 'Confirm cancellation', exact: true }).click();
    await containsText(record, 'Cancellation: confirmed');
    await containsText(visitor.locator('main'), 'Cancellation: confirmed');
    expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: 5, committedQuantity: 0, availableQuantity: 5, revision: 3 });
    await count(record.getByRole('button', { name: 'Mark fulfilled', exact: true }), 0);
    await count(record.getByRole('button', { name: 'Record full external payment', exact: true }), 0);
    for (const operation of [() => shop.client.mutation(api.orders.fulfill, { businessId: shop.businessId, orderId: saved.orderId }), () => shop.client.mutation(api.orders.recordReceipt, { businessId: shop.businessId, orderId: saved.orderId, amountPaise: 240100, method: 'cash', reference: '', note: '', operationId: crypto.randomUUID() })]) await expect(operation().then(() => true)).rejects.toThrow(/cancelled/);
    await expect(shop.client.mutation(api.orderAdjustments.approveReturn, { businessId: shop.businessId, orderId: saved.orderId, reason: 'Never handed over', operationId: crypto.randomUUID() }).then(() => true)).rejects.toThrow(/fulfilled/);
    await expect(shop.client.mutation(api.orderAdjustments.restockReturn, { businessId: shop.businessId, orderId: saved.orderId, note: 'Cannot add released units again', operationId: crypto.randomUUID() }).then(() => true)).rejects.toThrow(/fulfilled/);
    const cancelled = (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0];
    await shop.client.mutation(api.orderAdjustments.resolveCancellation, { businessId: shop.businessId, orderId: saved.orderId, decision: 'confirm', reason: 'Confirmed before handover', operationId: cancelled.cancellationAudit!.operationId });
    expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: 5, committedQuantity: 0, availableQuantity: 5, revision: 3 });
    expect(cancelled.items).toEqual(saved.items); expect(cancelled.submittedAt).toBe(saved.submittedAt); expect(cancelled.source).toBe('website');
    expect((await shop.client.query(api.analytics.conversions, { businessId: shop.businessId, days: 30, throughDay: Math.floor(Date.now() / 86_400_000), workflow: 'orders' })).count).toBe(1);
    await reloadPrivate(visitor); await containsText(visitor.locator('main'), 'Cancellation: confirmed');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await visitors.close(); }
});

test('owner approves a full merchandise return and explicitly restocks sellable units once without rewriting the sale', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, request, 'pickup-return.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Counter' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const token = await anonymous.action(api.orderLinks.prepare, {});
  const saved = await anonymous.action(api.orderLinks.submit, { businessId: shop.businessId, hostname: shop.hostname, token,
    items: shop.product.variants.map((variant, i) => ({ productId: shop.product.productId, variantId: variant.id, quantity: i === 0 ? 2 : 1, expectedUnitPricePaise: i === 0 ? 120050 : 150025 })), shopperName: 'Returned merchandise', phone: '9876543210', pickupArrangement: 'Saturday' });
  const command = { businessId: shop.businessId, orderId: saved.orderId };
  await shop.client.mutation(api.orders.accept, command);
  await shop.client.mutation(api.orders.recordReceipt, { ...command, amountPaise: 390125, method: 'upi', reference: 'Original receipt', note: 'Permanent original note', operationId: crypto.randomUUID() });
  await shop.client.mutation(api.orders.fulfill, command);
  const original = (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0];
  const changed = await shop.client.mutation(api.products.save, { businessId: shop.businessId, productId: shop.product.productId, revision: shop.product.revision,
    name: 'Catalog edited after sale', description: 'New catalog details', pricePaise: 999900, photoIds: shop.product.photoIds, variants: [{ id: shop.product.variants[1].id, size: 'XL', color: 'Green' }] });
  await shop.client.mutation(api.products.review, { businessId: shop.businessId, productId: changed.productId });
  await shop.client.mutation(api.products.publish, { businessId: shop.businessId, productId: changed.productId, revision: changed.revision });
  expect((await shop.client.query(api.stock.get, { businessId: shop.businessId, productId: shop.product.productId, variantId: shop.product.variants[0].id })).active).toBe(false);
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/dashboard/${shop.businessId}`);
  const record = page.getByRole('article', { name: 'Order for Returned merchandise', exact: true });
  await record.getByLabel('Full return reason', { exact: true }).fill('All items returned for size');
  await record.getByRole('button', { name: 'Approve full merchandise return', exact: true }).click();
  await containsText(record, 'Return: approved');
  for (const [i, variant] of shop.product.variants.entries()) expect(await shop.client.query(api.stock.get, { businessId: shop.businessId, productId: shop.product.productId, variantId: variant.id })).toMatchObject({ allocatedQuantity: i === 0 ? 3 : 4, committedQuantity: 0, revision: 3 });
  await record.getByLabel('Refund approval reason', { exact: true }).fill('Full returned merchandise refund');
  await record.getByRole('button', { name: 'Approve full external refund', exact: true }).click();
  await containsText(record, 'Refund: approved');
  await record.getByLabel('External refund method', { exact: true }).selectOption('upi');
  await record.getByLabel('Refund reference', { exact: true }).fill('Refund reference 19');
  await record.getByLabel('Private refund note', { exact: true }).fill('Owner-only refund note');
  await record.getByRole('button', { name: 'Record full external refund', exact: true }).click();
  await containsText(record, 'Refund: recorded');
  const refunded = (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0];
  await shop.client.mutation(api.orderAdjustments.recordRefund, { ...command, amountPaise: 390125, method: 'upi', reference: 'Refund reference 19', note: 'Owner-only refund note', operationId: refunded.refundAudit!.operationId });
  for (const [i, variant] of shop.product.variants.entries()) expect(await shop.client.query(api.stock.get, { businessId: shop.businessId, productId: shop.product.productId, variantId: variant.id })).toMatchObject({ allocatedQuantity: i === 0 ? 3 : 4, committedQuantity: 0, revision: 3 });
  expect(refunded).toMatchObject({ collectedPaise: 390125, refundedPaise: 390125, netCollectedPaise: 0, receipt: original.receipt, receiptAudit: original.receiptAudit });
  await record.getByLabel('Sellable return restock note', { exact: true }).fill('Inspected all units, sellable');
  await record.getByRole('checkbox', { name: 'Every returned unit is sellable', exact: true }).check();
  await record.getByRole('button', { name: 'Restock full sellable return', exact: true }).click();
  await containsText(record, 'Return: restocked');
  const returned = (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0];
  const restock = { ...command, note: 'Inspected all units, sellable', operationId: returned.returnAudit!.restock!.operationId };
  const owners = await browser.newContext();
  try {
    const otherPage = await owners.newPage(); await signIn(otherPage, 'a'); const other = await directClient(otherPage);
    await Promise.all([shop.client.mutation(api.orderAdjustments.restockReturn, restock), other.mutation(api.orderAdjustments.restockReturn, restock)]);
    await expect(other.mutation(api.orderAdjustments.restockReturn, { ...restock, note: 'Changed command' }).then(() => true)).rejects.toThrow(/different restock/);
    await expect(other.mutation(api.orderAdjustments.restockReturn, { ...restock, operationId: crypto.randomUUID() }).then(() => true)).rejects.toThrow(/already restocked/);
  } finally { await owners.close(); }
  for (const variant of shop.product.variants) {
    const ref = { businessId: shop.businessId, productId: shop.product.productId, variantId: variant.id };
    expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: 5, committedQuantity: 0, availableQuantity: 5, revision: 4 });
    const history = await shop.client.query(api.stock.history, { ...ref, paginationOpts: { numItems: 20, cursor: null } });
    expect(history.page.map(m => m.reason)).toEqual(['sellable_return', 'fulfilled_sale', 'accepted_sale', 'opening']);
  }
  expect(returned).toMatchObject({ items: original.items, source: 'website', submittedAt: original.submittedAt, acceptedAt: original.acceptedAt, fulfilledAt: original.fulfilledAt, receipt: original.receipt, receiptAudit: original.receiptAudit, paymentStatus: 'paid', fulfillmentStatus: 'fulfilled', collectedPaise: 390125, refundedPaise: 390125 });
  expect(await anonymous.query(api.orders.privateView, { businessId: shop.businessId, orderId: saved.orderId, token })).toMatchObject({ returnStatus: 'restocked', paymentStatus: 'paid', fulfillmentStatus: 'fulfilled' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('cancellation and refund races preserve other commitments and append only one receipt-backed refund', async ({ page, browser, request }) => {
  test.setTimeout(180_000);
  const shop = await prepare(page, request, 'pickup-adjustment-races.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Counter' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), paginationOpts = { numItems: 20, cursor: null };
  const refs = shop.product.variants.map(variant => ({ businessId: shop.businessId, productId: shop.product.productId, variantId: variant.id }));
  async function submit(shopperName: string) {
    const token = await anonymous.action(api.orderLinks.prepare, {});
    const saved = await anonymous.action(api.orderLinks.submit, { businessId: shop.businessId, hostname: shop.hostname, token,
      items: refs.map((ref, i) => ({ productId: ref.productId, variantId: ref.variantId, quantity: 1, expectedUnitPricePaise: i === 0 ? 120050 : 150025 })), shopperName, phone: '9876543210', pickupArrangement: 'Monday' });
    return { businessId: shop.businessId, orderId: saved.orderId, token };
  }
  const pending = await submit('Pending cancellation'), protectedOrder = await submit('Protected other commitment'), receiptRace = await submit('Receipt cancellation race'), fulfillmentRace = await submit('Handover cancellation race'), sold = await submit('Sold cancelled merchandise'), retry = await submit('Refund same-key contention');
  const owners = await browser.newContext();
  try {
    const otherPage = await owners.newPage(); await signIn(otherPage, 'a'); const other = await directClient(otherPage);
    const command = (order: typeof pending) => ({ businessId: order.businessId, orderId: order.orderId });
    const requestCancel = (order: typeof pending) => anonymous.mutation(api.orderAdjustments.requestCancellation, { ...order, reason: 'Please cancel' });
    const resolve = (order: typeof pending, decision: 'confirm' | 'decline' = 'confirm') => ({ ...command(order), decision, reason: 'Owner reviewed', operationId: crypto.randomUUID() });
    const collect = (order: typeof pending) => ({ ...command(order), amountPaise: 270075, method: 'upi' as const, reference: 'Original full collection', note: 'Private original receipt', operationId: crypto.randomUUID() });
    const balances = () => Promise.all(refs.map(ref => shop.client.query(api.stock.get, ref)));
    const view = (order: typeof pending) => anonymous.query(api.orders.privateView, order);
    const ownerView = async (order: typeof pending) => (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts })).page.find(row => row.orderId === order.orderId)!;
    for (const access of [{ ...pending, token: '' }, { ...pending, token: '0'.repeat(64) }, { ...pending, orderId: sold.orderId }, { ...pending, businessId: 'invalid' }, { ...pending, orderId: `P-${pending.orderId}` }]) await expect(anonymous.mutation(api.orderAdjustments.requestCancellation, { ...access, reason: 'Invalid link attempt' }).then(() => true)).rejects.toThrow(/link unavailable/);
    for (const reason of ['', ' ', 'x'.repeat(501)]) await expect(anonymous.mutation(api.orderAdjustments.requestCancellation, { ...pending, reason }).then(() => true)).rejects.toThrow(/1–500/);
    await shop.client.mutation(api.orders.revokeLink, command(pending));
    await expect(requestCancel(pending).then(() => true)).rejects.toThrow(/link unavailable/);
    const replacement = await shop.client.action(api.orderLinks.reissue, command(pending));
    await expect(requestCancel(pending).then(() => true)).rejects.toThrow(/link unavailable/);
    pending.token = replacement.token;
    const beforePending = await balances();
    const requested = await Promise.all([requestCancel(pending), requestCancel(pending)]); expect(requested[0]).toEqual(requested[1]);
    await expect(anonymous.mutation(api.orderAdjustments.requestCancellation, { ...pending, reason: 'Changed request' }).then(() => true)).rejects.toThrow(/different reason/);
    const pendingDecision = resolve(pending);
    const resolved = await Promise.all([shop.client.mutation(api.orderAdjustments.resolveCancellation, pendingDecision), other.mutation(api.orderAdjustments.resolveCancellation, pendingDecision)]); expect(resolved[0]).toEqual(resolved[1]);
    expect(await balances()).toEqual(beforePending);
    for (const action of [() => shop.client.mutation(api.orders.accept, command(pending)), () => shop.client.mutation(api.orders.reject, { ...command(pending), reason: 'Already cancelled' }), () => shop.client.mutation(api.orders.fulfill, command(pending)), () => shop.client.mutation(api.orders.recordReceipt, collect(pending))]) await expect(action().then(() => true)).rejects.toThrow(/cancelled/);
    await expect(shop.client.mutation(api.orderAdjustments.resolveCancellation, { ...pendingDecision, decision: 'decline' }).then(() => true)).rejects.toThrow(/different cancellation/);
    await expect(shop.client.mutation(api.orderAdjustments.resolveCancellation, { ...pendingDecision, operationId: crypto.randomUUID() }).then(() => true)).rejects.toThrow(/unresolved/);
    await expect(shop.client.mutation(api.orderAdjustments.approveReturn, { ...command(pending), reason: 'No handed over goods', operationId: crypto.randomUUID() }).then(() => true)).rejects.toThrow(/fulfilled/);
    await expect(shop.client.mutation(api.orderAdjustments.restockReturn, { ...command(pending), note: 'No goods', operationId: crypto.randomUUID() }).then(() => true)).rejects.toThrow(/fulfilled/);
    await shop.client.mutation(api.orders.accept, command(protectedOrder)); await requestCancel(protectedOrder);
    const beforeDecline = await balances(); const decline = resolve(protectedOrder, 'decline');
    await shop.client.mutation(api.orderAdjustments.resolveCancellation, decline);
    expect(await balances()).toEqual(beforeDecline); expect(await view(protectedOrder)).toMatchObject({ cancellationStatus: 'declined', fulfillmentStatus: 'unfulfilled' });
    await shop.client.mutation(api.orders.accept, command(receiptRace)); await requestCancel(receiptRace);
    const raceReceipt = collect(receiptRace);
    const receiptResults = await Promise.allSettled([shop.client.mutation(api.orderAdjustments.resolveCancellation, resolve(receiptRace)), other.mutation(api.orders.recordReceipt, raceReceipt)]);
    expect(receiptResults[0].status).toBe('fulfilled');
    const afterReceiptRace = await ownerView(receiptRace);
    expect(afterReceiptRace).toMatchObject({ cancellationStatus: 'confirmed', fulfillmentStatus: 'unfulfilled', outstandingPaise: 0 });
    if (receiptResults[1].status === 'fulfilled') expect(afterReceiptRace).toMatchObject({ collectedPaise: 270075, receipt: { method: 'upi' } });
    else { expect(String(receiptResults[1].reason)).toMatch(/cancelled/); expect(afterReceiptRace.collectedPaise).toBe(0); }
    for (const balance of await balances()) expect(balance).toMatchObject({ allocatedQuantity: 5, committedQuantity: 1, availableQuantity: 4 });
    await expect(other.mutation(api.orders.recordReceipt, collect(receiptRace)).then(() => true)).rejects.toThrow(/cancelled/);
    await shop.client.mutation(api.orders.accept, command(fulfillmentRace)); await requestCancel(fulfillmentRace);
    const fulfillmentResults = await Promise.allSettled([shop.client.mutation(api.orderAdjustments.resolveCancellation, resolve(fulfillmentRace)), other.mutation(api.orders.fulfill, command(fulfillmentRace))]);
    expect(fulfillmentResults[0].status).toBe('fulfilled');
    const handoverWon = fulfillmentResults[1].status === 'fulfilled';
    if (!handoverWon) expect(String((fulfillmentResults[1] as PromiseRejectedResult).reason)).toMatch(/cancelled/);
    const totalAfterRace = handoverWon ? 4 : 5;
    for (const balance of await balances()) expect(balance).toMatchObject({ allocatedQuantity: totalAfterRace, committedQuantity: 1, availableQuantity: totalAfterRace - 1 });
    await shop.client.mutation(api.orders.accept, command(sold));
    const soldReceipt = collect(sold); await shop.client.mutation(api.orders.recordReceipt, soldReceipt); await shop.client.mutation(api.orders.fulfill, command(sold));
    const originalSold = await ownerView(sold), beforeSoldCancellation = await balances();
    await expect(shop.client.mutation(api.orderAdjustments.recordRefund, { ...collect(pending), operationId: crypto.randomUUID() }).then(() => true)).rejects.toThrow(/original external receipt/);
    await expect(shop.client.mutation(api.orderAdjustments.recordRefund, { ...soldReceipt, operationId: crypto.randomUUID() }).then(() => true)).rejects.toThrow(/approval/);
    const approval = { ...command(sold), receiptId: originalSold.receiptAudit!.receiptId, amountPaise: 270075, reason: 'Owner approved full refund', operationId: crypto.randomUUID() };
    await expect(shop.client.mutation(api.orderAdjustments.approveRefund, approval).then(() => true)).rejects.toThrow(/Confirm cancellation|approve the full/);
    await requestCancel(sold); const soldCancellation = resolve(sold); await shop.client.mutation(api.orderAdjustments.resolveCancellation, soldCancellation);
    await other.mutation(api.orderAdjustments.resolveCancellation, soldCancellation);
    await expect(other.mutation(api.orders.fulfill, command(sold)).then(() => true)).rejects.toThrow(/cancelled/);
    await expect(other.mutation(api.orders.recordReceipt, soldReceipt).then(() => true)).rejects.toThrow(/cancelled/);
    expect(await balances()).toEqual(beforeSoldCancellation);
    for (const amountPaise of [0, -1, 1.5, 270076, Number.MAX_SAFE_INTEGER + 1]) await expect(shop.client.mutation(api.orderAdjustments.approveRefund, { ...approval, amountPaise }).then(() => true)).rejects.toThrow(/full original receipt/);
    const approvals = await Promise.all([shop.client.mutation(api.orderAdjustments.approveRefund, approval), other.mutation(api.orderAdjustments.approveRefund, { ...approval, reason: '  Owner approved full refund  ' })]); expect(approvals[0]).toEqual(approvals[1]);
    await expect(other.mutation(api.orderAdjustments.approveRefund, { ...approval, reason: 'Changed approval' }).then(() => true)).rejects.toThrow(/different refund approval/);
    const refund = { ...soldReceipt, method: 'other' as const, reference: 'External refund reference', note: 'Private refund audit', operationId: crypto.randomUUID() };
    for (const amountPaise of [0, -1, 1.5, 270076, Number.MAX_SAFE_INTEGER + 1]) await expect(shop.client.mutation(api.orderAdjustments.recordRefund, { ...refund, amountPaise }).then(() => true)).rejects.toThrow(/whole INR|remaining approved/);
    for (const change of [{ operationId: 'bad' }, { reference: 'x'.repeat(121) }, { note: 'x'.repeat(501) }]) await expect(shop.client.mutation(api.orderAdjustments.recordRefund, { ...refund, ...change }).then(() => true)).rejects.toThrow(/valid operation|reference up to/);
    const competingRefunds = [refund, { ...refund, operationId: crypto.randomUUID() }];
    const refunds = await Promise.allSettled([shop.client.mutation(api.orderAdjustments.recordRefund, competingRefunds[0]), other.mutation(api.orderAdjustments.recordRefund, competingRefunds[1])]);
    expect(refunds.filter(r => r.status === 'fulfilled')).toHaveLength(1); expect(refunds.filter(r => r.status === 'rejected')).toHaveLength(1);
    expect(String((refunds.find(r => r.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(/already been recorded/);
    const winningRefund = competingRefunds[refunds[0].status === 'fulfilled' ? 0 : 1];
    const retries = await Promise.all([shop.client.mutation(api.orderAdjustments.recordRefund, { ...winningRefund, note: '  Private refund audit  ' }), other.mutation(api.orderAdjustments.recordRefund, winningRefund)]); expect(retries[0]).toEqual(retries[1]);
    for (const change of [{ amountPaise: 270074 }, { method: 'cash' as const }, { reference: 'Changed' }, { note: 'Changed' }]) await expect(other.mutation(api.orderAdjustments.recordRefund, { ...winningRefund, ...change }).then(() => true)).rejects.toThrow(/different refund/);
    expect(await balances()).toEqual(beforeSoldCancellation);
    const finalSold = await ownerView(sold);
    expect(finalSold).toMatchObject({ source: 'website', items: originalSold.items, submittedAt: originalSold.submittedAt, acceptedAt: originalSold.acceptedAt, fulfilledAt: originalSold.fulfilledAt, receipt: originalSold.receipt, receiptAudit: originalSold.receiptAudit, fulfillmentStatus: 'fulfilled', paymentStatus: 'paid', collectedPaise: 270075, refundedPaise: 270075, netCollectedPaise: 0 });
    const privateSold = await view(sold); expect(privateSold).toMatchObject({ cancellationStatus: 'confirmed', refundStatus: 'recorded', returnStatus: 'none', refundedPaise: 270075 });
    expect(JSON.stringify(privateSold)).not.toMatch(/actorId|operationId|Private refund|Private original|approvalReason|receiptId|refundAudit/);
    await shop.client.mutation(api.orders.accept, command(retry)); const retryReceipt = collect(retry); await shop.client.mutation(api.orders.recordReceipt, retryReceipt);
    await requestCancel(retry); await shop.client.mutation(api.orderAdjustments.resolveCancellation, resolve(retry));
    const retryPaid = await ownerView(retry), retryApproval = { ...approval, ...command(retry), receiptId: retryPaid.receiptAudit!.receiptId, operationId: crypto.randomUUID() };
    await expect(shop.client.mutation(api.orderAdjustments.approveRefund, { ...retryApproval, receiptId: originalSold.receiptAudit!.receiptId }).then(() => true)).rejects.toThrow(/full original receipt/);
    await shop.client.mutation(api.orderAdjustments.approveRefund, retryApproval);
    const sameKey = { ...winningRefund, ...command(retry), method: 'cash' as const, operationId: crypto.randomUUID() };
    const sameKeyResults = await Promise.all([shop.client.mutation(api.orderAdjustments.recordRefund, sameKey), other.mutation(api.orderAdjustments.recordRefund, sameKey)]); expect(sameKeyResults[0]).toEqual(sameKeyResults[1]);
    await expect(other.mutation(api.orderAdjustments.recordRefund, { ...sameKey, orderId: sold.orderId }).then(() => true)).rejects.toThrow(/different refund/);
    const ledger = await shop.client.query(api.orderAdjustments.refundHistory, { businessId: shop.businessId, paginationOpts });
    expect(ledger.page).toHaveLength(2); expect(ledger.page.map(r => r.method).sort()).toEqual(['cash', 'other']);
    for (const row of ledger.page) expect(row).toMatchObject({ source: 'website', currency: 'INR', amountPaise: 270075, approvedBy: expect.any(String), approvedAt: expect.any(Number), recordedAt: expect.any(Number) });
    expect((await shop.client.query(api.analytics.conversions, { businessId: shop.businessId, days: 30, throughDay: Math.floor(Date.now() / 86_400_000), workflow: 'orders' })).count).toBe(6);
    for (const balance of await balances()) expect(balance).toMatchObject({ allocatedQuantity: totalAfterRace - 1, committedQuantity: 1, availableQuantity: totalAfterRace - 2 });
    for (const ref of refs) {
      const history = await shop.client.query(api.stock.history, { ...ref, paginationOpts });
      expect(history.page.filter(m => m.reason === 'sellable_return')).toHaveLength(0);
      expect(history.page.filter(m => m.reason === 'cancellation_release')).toHaveLength(handoverWon ? 2 : 3);
      expect(history.page.filter(m => m.reason === 'fulfilled_sale')).toHaveLength(handoverWon ? 2 : 1);
    }
    const returnApproval = { ...command(sold), reason: 'Received full sellable return', operationId: crypto.randomUUID() };
    const returnApprovals = await Promise.all([shop.client.mutation(api.orderAdjustments.approveReturn, returnApproval), other.mutation(api.orderAdjustments.approveReturn, returnApproval)]); expect(returnApprovals[0]).toEqual(returnApprovals[1]);
    const firstRestock = { ...command(sold), note: 'Every unit inspected and sellable', operationId: crypto.randomUUID() };
    const firstRestocks = await Promise.all([shop.client.mutation(api.orderAdjustments.restockReturn, firstRestock), other.mutation(api.orderAdjustments.restockReturn, firstRestock)]); expect(firstRestocks[0]).toEqual(firstRestocks[1]);
    for (const ref of refs) {
      expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: totalAfterRace, committedQuantity: 1, availableQuantity: totalAfterRace - 1 });
      const history = await shop.client.query(api.stock.history, { ...ref, paginationOpts }); expect(history.page.filter(m => m.reason === 'sellable_return')).toHaveLength(1);
    }
  } finally { await owners.close(); }
});

test('one returned unit and an actual partial refund preserve the other fulfilled line and gross receipt', async ({ page, request }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, request, 'partial-return.localhost');
  const { client, businessId, product, hostname } = shop;
  await client.mutation(api.orders.saveSettings, { businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Counter' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), token = await anonymous.action(api.orderLinks.prepare, {});
  const saved = await anonymous.action(api.orderLinks.submit, { businessId, hostname, token, items: product.variants.map((variant, i) => ({ productId: product.productId, variantId: variant.id, quantity: 1, expectedUnitPricePaise: i ? 150025 : 120050 })), shopperName: 'Partial return shopper', phone: '9876543210', pickupArrangement: 'Counter' });
  const scope = { businessId, orderId: saved.orderId };
  await client.mutation(api.orders.accept, scope);
  const receipt = await client.mutation(api.orders.recordReceipt, { ...scope, amountPaise: 270075, method: 'cash', reference: 'Permanent receipt', note: 'Private receipt', operationId: crypto.randomUUID() });
  await client.mutation(api.orders.fulfill, scope);
  const original = await client.query(api.orders.ownerGet, scope);
  const returned = { ...scope, reason: 'Only the blue shirt came back', operationId: crypto.randomUUID(), lines: [{ variantId: product.variants[0].id, quantity: 1, sellableQuantity: 1 }] };
  await client.mutation(api.orderAdjustments.approveReturn, returned);
  const approval = { ...scope, receiptId: receipt.receiptId, amountPaise: 120050, reason: 'Refund the returned blue shirt', operationId: crypto.randomUUID() };
  await client.mutation(api.orderAdjustments.approveRefund, approval);
  await client.mutation(api.orderAdjustments.recordRefund, { ...scope, approvalOperationId: approval.operationId, amountPaise: 120050, method: 'upi', reference: 'Real partial transfer', note: 'Private refund', operationId: crypto.randomUUID() });
  for (const variant of product.variants) expect(await client.query(api.stock.get, { businessId, productId: product.productId, variantId: variant.id })).toMatchObject({ allocatedQuantity: 4, committedQuantity: 0 });
  await client.mutation(api.orderAdjustments.restockReturn, { ...scope, lines: [{ variantId: product.variants[0].id, quantity: 1 }], note: 'Received and inspected blue shirt', operationId: crypto.randomUUID() });
  expect(await client.query(api.stock.get, { businessId, productId: product.productId, variantId: product.variants[0].id })).toMatchObject({ allocatedQuantity: 5, committedQuantity: 0 });
  expect(await client.query(api.stock.get, { businessId, productId: product.productId, variantId: product.variants[1].id })).toMatchObject({ allocatedQuantity: 4, committedQuantity: 0 });
  const after = await client.query(api.orders.ownerGet, scope);
  expect(after).toMatchObject({ items: original.items, receipt: original.receipt, receiptAudit: original.receiptAudit, source: 'website', paymentStatus: 'paid', fulfillmentStatus: 'fulfilled', collectedPaise: 270075, refundedPaise: 120050, netCollectedPaise: 150025 });
  expect(after.returnQuantities).toEqual(expect.arrayContaining([expect.objectContaining({ variantId: product.variants[0].id, returnedQuantity: 1, sellableQuantity: 1, restockedQuantity: 1 }), expect.objectContaining({ variantId: product.variants[1].id, returnedQuantity: 0 })]));
  const privateView = await anonymous.query(api.orders.privateView, { ...scope, token });
  expect(privateView).toMatchObject({ refundedPaise: 120050, netCollectedPaise: 150025, items: original.items, returnQuantities: after.returnQuantities });
  expect(JSON.stringify(privateView)).not.toMatch(/Private refund|Private receipt|operationId|actorId|receiptId/);
});

test('phone mixed returns dispose damaged units and multiple partial refunds race safely without changing gross money or other stock', async ({ page, browser, request }) => {
  test.setTimeout(180_000);
  const shop = await prepare(page, request, 'mixed-return.localhost');
  const { client, businessId, product, hostname } = shop;
  await client.mutation(api.orders.saveSettings, { businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Counter' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), token = await anonymous.action(api.orderLinks.prepare, {});
  const saved = await anonymous.action(api.orderLinks.submit, { businessId, hostname, token, items: product.variants.map((variant, i) => ({ productId: product.productId, variantId: variant.id, quantity: i ? 1 : 3, expectedUnitPricePaise: i ? 150025 : 120050 })), shopperName: 'Mixed return shopper', phone: '9876543210', pickupArrangement: 'Counter' });
  const scope = { businessId, orderId: saved.orderId }, paginationOpts = { numItems: 20, cursor: null };
  await client.mutation(api.orders.accept, scope);
  const receipt = await client.mutation(api.orders.recordReceipt, { ...scope, amountPaise: 510175, method: 'cash', reference: 'Original gross', note: 'PRIVATE original', operationId: crypto.randomUUID() });
  await client.mutation(api.orders.fulfill, scope);
  const original = await client.query(api.orders.ownerGet, scope);
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/dashboard/${businessId}/orders/${saved.orderId}`);
  const merchandise = page.getByRole('region', { name: 'Merchandise return', exact: true });
  await merchandise.getByLabel('Choose quantities by saved line', { exact: true }).check();
  await merchandise.getByLabel('Returned quantity · M · Blue', { exact: true }).fill('2');
  await merchandise.getByLabel('Sellable returned quantity · M · Blue', { exact: true }).fill('2');
  await merchandise.getByLabel('Returned quantity · L · Red', { exact: true }).fill('1');
  await merchandise.getByLabel('Sellable returned quantity · L · Red', { exact: true }).fill('1');
  await merchandise.getByLabel('Return reason', { exact: true }).fill('Two sellable blue shirts, one damaged red shirt received');
  await merchandise.getByRole('button', { name: 'Approve selected merchandise return', exact: true }).click();
  await expect(merchandise.getByRole('status')).toContainText('Merchandise return approved');
  const owners = await browser.newContext();
  try {
    const otherPage = await owners.newPage(); await signIn(otherPage, 'a'); const other = await directClient(otherPage);
    const returnCommand = { ...scope, reason: 'Final blue shirt received damaged', lines: [{ variantId: product.variants[0].id, quantity: 1, sellableQuantity: 0 }], operationId: crypto.randomUUID() };
    const returns = await Promise.allSettled([client.mutation(api.orderAdjustments.approveReturn, returnCommand), other.mutation(api.orderAdjustments.approveReturn, { ...returnCommand, operationId: crypto.randomUUID() })]);
    expect(returns.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const actions = (await client.query(api.orderAdjustments.returnHistory, { ...scope, paginationOpts })).page;
    const lastReturn = actions.find(row => row.reason === returnCommand.reason)!;
    const replay = { ...returnCommand, operationId: lastReturn.operationId };
    expect(await client.mutation(api.orderAdjustments.approveReturn, replay)).toEqual(await other.mutation(api.orderAdjustments.approveReturn, replay));
    await expect(other.mutation(api.orderAdjustments.approveReturn, { ...replay, lines: [{ ...replay.lines[0], sellableQuantity: 1 }] })).rejects.toThrow(/different return approval/);
    await merchandise.getByLabel('Restock quantity · M · Blue', { exact: true }).fill('1');
    await merchandise.getByLabel('Sellable return restock note', { exact: true }).fill('First inspected sellable unit');
    await merchandise.getByRole('button', { name: 'Restock selected sellable units', exact: true }).click();
    await expect(merchandise.getByRole('status')).toContainText('restocked once');
    const restock = { ...scope, lines: [{ variantId: product.variants[0].id, quantity: 1 }], note: 'Final inspected sellable unit', operationId: crypto.randomUUID() };
    const restocks = await Promise.allSettled([client.mutation(api.orderAdjustments.restockReturn, restock), other.mutation(api.orderAdjustments.restockReturn, { ...restock, operationId: crypto.randomUUID() })]);
    expect(restocks.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const restockAction = (await client.query(api.orderAdjustments.returnHistory, { ...scope, paginationOpts })).page.find(row => row.reason === restock.note)!;
    const replayRestock = { ...restock, operationId: restockAction.operationId };
    expect(await client.mutation(api.orderAdjustments.restockReturn, replayRestock)).toEqual(await other.mutation(api.orderAdjustments.restockReturn, replayRestock));
    await expect(other.mutation(api.orderAdjustments.restockReturn, { ...replayRestock, lines: [{ ...restock.lines[0], quantity: 2 }] })).rejects.toThrow(/different restock/);
    const inspection = merchandise.locator('details').filter({ has: page.getByText('Review sellable classification', { exact: true }) });
    await inspection.locator('summary').click();
    await inspection.getByLabel('Inspected sellable quantity · L · Red', { exact: true }).fill('0');
    await inspection.getByLabel('Classification reason', { exact: true }).fill('Inspection found the received red shirt damaged');
    await inspection.getByRole('button', { name: 'Record inspected classification', exact: true }).click();
    await expect(inspection.getByRole('status')).toContainText('Return classification recorded');
    await inspection.locator('summary').click();
    await expect(client.mutation(api.orderAdjustments.restockReturn, { ...restock, operationId: crypto.randomUUID(), lines: [{ variantId: product.variants[1].id, quantity: 1 }] })).rejects.toThrow(/sellable returned/);
    await expect(client.mutation(api.orderAdjustments.classifyReturn, { ...scope, lines: [{ variantId: product.variants[0].id, sellableQuantity: 1 }], note: 'Cannot relabel restocked units', operationId: crypto.randomUUID() })).rejects.toThrow(/already restocked/);
    await merchandise.getByRole('button', { name: 'Dispose unsellable returned units', exact: true }).click();
    await merchandise.getByLabel('Unsellable disposition quantity · M · Blue', { exact: true }).fill('1');
    await merchandise.getByLabel('Unsellable disposition quantity · L · Red', { exact: true }).fill('1');
    await merchandise.getByLabel('Unsellable disposition note', { exact: true }).fill('Received damaged merchandise removed from sale');
    await merchandise.getByRole('button', { name: 'Record unsellable disposition', exact: true }).click();
    await expect(merchandise.getByRole('status')).toContainText('Unsellable return disposition recorded');
    const closed = await client.query(api.orders.ownerGet, scope);
    expect(closed).toMatchObject({ returnStatus: 'disposed', refundedPaise: 0, collectedPaise: 510175 });
    expect((await client.query(api.businessActivity.snapshot, { businessId, currentMinute: Date.now() })).attention.find(item => item.id === `order-${saved.orderId}`)?.reasons).toContain('Review external refund');
    const refund = page.getByRole('region', { name: 'External order refund', exact: true });
    await refund.getByLabel('Refund amount (INR)', { exact: true }).fill('1200.50');
    await refund.getByLabel('Refund approval reason', { exact: true }).fill('Actual first partial refund');
    await refund.getByRole('button', { name: 'Approve external refund', exact: true }).click();
    await refund.getByLabel('External refund method', { exact: true }).selectOption('upi');
    await refund.getByLabel('Refund reference', { exact: true }).fill('First actual transfer');
    await refund.getByRole('button', { name: 'Record external refund', exact: true }).click();
    await expect(refund.getByRole('status')).toContainText('External refund recorded');
    expect((await client.query(api.businessActivity.snapshot, { businessId, currentMinute: Date.now() })).attention.some(item => item.id === `order-${saved.orderId}`)).toBe(false);
    const second = { ...scope, receiptId: receipt.receiptId, amountPaise: 150025, reason: 'Second actual partial refund', operationId: crypto.randomUUID() };
    const approvals = await Promise.all([client.mutation(api.orderAdjustments.approveRefund, second), other.mutation(api.orderAdjustments.approveRefund, second)]); expect(approvals[0]).toEqual(approvals[1]);
    const recordSecond = { ...scope, approvalOperationId: second.operationId, amountPaise: 150025, method: 'other' as const, note: 'PRIVATE second', reference: 'Second actual transfer', operationId: crypto.randomUUID() };
    const refunds = await Promise.all([client.mutation(api.orderAdjustments.recordRefund, recordSecond), other.mutation(api.orderAdjustments.recordRefund, recordSecond)]); expect(refunds[0]).toEqual(refunds[1]);
    await expect(other.mutation(api.orderAdjustments.recordRefund, { ...recordSecond, amountPaise: 150026 })).rejects.toThrow(/different refund/);
    const customerId = await client.mutation(api.customers.create, { businessId, name: 'Mixed return shopper', phone: '9876543210', email: '', notes: '' });
    await client.mutation(api.customerHistory.change, { businessId, customerId, recordId: saved.orderId, kind: 'order', expectedVersion: 0, requestKey: crypto.randomUUID() });
    expect(await client.query(api.customerHistory.spending, { businessId, customerId })).toMatchObject({ complete: true, collectedPaise: 510175, refundedPaise: 270075, netPaise: 240100 });
    const history = await client.query(api.customerHistory.list, { businessId, customerId, paginationOpts });
    expect(history.page[0].refunds.map(row => row.amountPaise)).toEqual([150025, 120050]);
    const today = new Date().toISOString().slice(0, 10), reportArgs = { businessId, fromDate: today, throughDate: today, source: 'website' as const, method: 'all' as const };
    expect(await client.query(api.recordedFinances.report, reportArgs)).toMatchObject({ complete: true, totals: { collectedPaise: 510175, refundedPaise: 270075, netPaise: 240100, outstandingPaise: 0 } });
    expect(await client.query(api.recordedFinances.report, { ...reportArgs, method: 'upi' })).toMatchObject({ complete: true, totals: { collectedPaise: 0, refundedPaise: 120050, netPaise: -120050 } });
    const finalApproval = { ...second, amountPaise: 240100, reason: 'Remaining actual refund', operationId: crypto.randomUUID() };
    const approvalRaces = await Promise.allSettled([client.mutation(api.orderAdjustments.approveRefund, finalApproval), other.mutation(api.orderAdjustments.approveRefund, { ...finalApproval, operationId: crypto.randomUUID() })]);
    expect(approvalRaces.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const lastApproval = (await client.query(api.orderAdjustments.refundApprovalHistory, { ...scope, paginationOpts })).page.find(row => row.amountPaise === 240100)!;
    const lastRefund = { ...recordSecond, approvalOperationId: lastApproval.operationId, amountPaise: 240100, operationId: crypto.randomUUID() };
    const recordingRaces = await Promise.allSettled([client.mutation(api.orderAdjustments.recordRefund, lastRefund), other.mutation(api.orderAdjustments.recordRefund, { ...lastRefund, operationId: crypto.randomUUID() })]);
    expect(recordingRaces.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    await expect(client.mutation(api.orderAdjustments.approveRefund, { ...second, amountPaise: 1, operationId: crypto.randomUUID() })).rejects.toThrow(/remaining refundable/);
    const final = await client.query(api.orders.ownerGet, scope);
    expect(final).toMatchObject({ items: original.items, receipt: original.receipt, receiptAudit: original.receiptAudit, fulfillmentStatus: 'fulfilled', paymentStatus: 'paid', collectedPaise: 510175, refundedPaise: 510175, netCollectedPaise: 0 });
    for (const variant of product.variants) expect(await client.query(api.stock.get, { businessId, productId: product.productId, variantId: variant.id })).toMatchObject({ allocatedQuantity: 4, committedQuantity: 0 });
    const blueHistory = await client.query(api.stock.history, { businessId, productId: product.productId, variantId: product.variants[0].id, paginationOpts });
    expect(blueHistory.page.filter(row => row.reason === 'sellable_return').map(row => row.quantity)).toEqual([1, 1]);
    const redHistory = await client.query(api.stock.history, { businessId, productId: product.productId, variantId: product.variants[1].id, paginationOpts });
    expect(redHistory.page.filter(row => row.reason === 'sellable_return')).toHaveLength(0);
    await expect(anonymous.mutation(api.orderAdjustments.disposeUnsellableReturn, { ...scope, note: 'No owner access', operationId: crypto.randomUUID() })).rejects.toThrow(/Sign in again|unavailable/);
    await page.reload();
    await expect(page.getByLabel('Refunded amount', { exact: true })).toHaveText('₹5,101.75');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await owners.close(); }
});

test('phone money review keeps payment explicitly and later returned quantities reopen it without replaying old decisions', async ({ page, browser, request }) => {
  test.setTimeout(180_000);
  const shop = await prepare(page, request, 'return-money-review.localhost');
  const { client, businessId, product, hostname } = shop;
  await client.mutation(api.orders.saveSettings, { businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Counter' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), token = await anonymous.action(api.orderLinks.prepare, {});
  const saved = await anonymous.action(api.orderLinks.submit, { businessId, hostname, token, items: product.variants.map((variant, i) => ({ productId: product.productId, variantId: variant.id, quantity: i ? 1 : 2, expectedUnitPricePaise: i ? 150025 : 120050 })), shopperName: 'Independent money review', phone: '9876543210', pickupArrangement: 'Counter' });
  const scope = { businessId, orderId: saved.orderId }, paginationOpts = { numItems: 20, cursor: null };
  await client.mutation(api.orders.accept, scope);
  const receipt = await client.mutation(api.orders.recordReceipt, { ...scope, amountPaise: 390125, method: 'cash', reference: 'Permanent full receipt', note: '', operationId: crypto.randomUUID() });
  await client.mutation(api.orders.fulfill, scope);
  const original = await client.query(api.orders.ownerGet, scope), blue = product.variants[0].id, red = product.variants[1].id;
  await client.mutation(api.orderAdjustments.approveReturn, { ...scope, lines: [{ variantId: blue, quantity: 1, sellableQuantity: 0 }], reason: 'First actual unit received damaged', operationId: crypto.randomUUID() });
  await client.mutation(api.orderAdjustments.disposeUnsellableReturn, { ...scope, lines: [{ variantId: blue, quantity: 1 }], note: 'Damaged unit removed from sale', operationId: crypto.randomUUID() });
  for (let i = 0; i < 51; i++) {
    const newer = await anonymous.action(api.orderLinks.submit, { businessId, hostname, token: await anonymous.action(api.orderLinks.prepare, {}), items: [{ productId: product.productId, variantId: blue, quantity: 1, expectedUnitPricePaise: 120050 }], shopperName: `Newer resolved request ${i}`, phone: '9876543210', pickupArrangement: 'Counter' });
    await client.mutation(api.orders.reject, { businessId, orderId: newer.orderId, reason: 'Resolved without stock or money' });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/dashboard/${businessId}/activity`);
  const attention = page.getByRole('article', { name: `Attention order-${saved.orderId}`, exact: true });
  await expect(attention).toContainText('Review external refund');
  await attention.getByRole('link', { name: 'Open record', exact: true }).click();
  const money = page.getByRole('region', { name: 'External order refund', exact: true }), review = money.getByRole('region', { name: 'Money review', exact: true });
  await expect(review).toBeVisible();
  await review.getByLabel('Money review reason', { exact: true }).fill('PRIVATE inspected wear: no further refund agreed after review');
  await review.getByRole('button', { name: 'Complete review with no further refund', exact: true }).click();
  await expect(review).toContainText('Money review recorded. No money movement or stock change was recorded.');
  const firstReview = (await client.query(api.orderAdjustments.moneyReviewHistory, { ...scope, paginationOpts })).page[0];
  expect(firstReview).toMatchObject({ outcome: 'no_further_refund', receiptId: receipt.receiptId, actorId: original.receiptAudit!.actorId, reason: 'PRIVATE inspected wear: no further refund agreed after review', at: expect.any(Number) });
  const decision = { ...scope, receiptId: receipt.receiptId, reviewVersion: firstReview.version, reason: firstReview.reason, operationId: firstReview.operationId };
  const retries = await Promise.all([client.mutation(api.orderAdjustments.completeMoneyReview, decision), client.mutation(api.orderAdjustments.completeMoneyReview, decision)]);
  expect(retries[0]).toEqual(retries[1]);
  expect((await client.query(api.orderAdjustments.moneyReviewHistory, { ...scope, paginationOpts })).page).toHaveLength(1);
  await expect(client.mutation(api.orderAdjustments.completeMoneyReview, { ...decision, reason: 'Changed decision' })).rejects.toThrow(/different money review/);
  expect(await client.query(api.orders.ownerGet, scope)).toMatchObject({ moneyReviewOpen: false, returnStatus: 'disposed', receipt: original.receipt, items: original.items, collectedPaise: 390125, refundedPaise: 0, netCollectedPaise: 390125 });
  expect((await client.query(api.orderAdjustments.orderRefundHistory, { ...scope, paginationOpts })).page).toHaveLength(0);
  await page.goto(`/dashboard/${businessId}/activity`);
  await expect(page.getByRole('region', { name: 'Needs attention', exact: true }).getByText('No attention items.', { exact: true })).toBeVisible();
  await expect(attention).toHaveCount(0);
  const activity = await client.query(api.businessActivity.history, { businessId, kind: 'order', source: 'website', paginationOpts });
  const completed = activity.page.filter(event => event.event === 'Money review completed; no further refund');
  expect(completed).toMatchObject([{ source: 'website', at: firstReview.at }]);
  expect(completed[0].amountPaise).toBeUndefined();
  expect(JSON.stringify(activity.page)).not.toMatch(/PRIVATE|operationId|actorId|receiptId|version/);
  const others = await browser.newContext();
  try {
    const pageB = await others.newPage(), ownerB = await provisionCapabilityBusiness(await signIn(pageB, 'b')); fixtures.push(ownerB);
    const clientB = await directClient(pageB), businessB = ownerB.businessId as Id<'businesses'>;
    for (const [actor, business] of [[anonymous, businessId], [clientB, businessId], [clientB, businessB]] as const) {
      await expect(actor.mutation(api.orderAdjustments.completeMoneyReview, { ...decision, businessId: business })).rejects.toThrow(/Sign in again|unavailable/);
      await expect(actor.query(api.orderAdjustments.moneyReviewHistory, { ...scope, businessId: business, paginationOpts })).rejects.toThrow(/Sign in again|unavailable/);
    }
    await ownerAccess(shop.owner, false);
    await expect(client.mutation(api.orderAdjustments.completeMoneyReview, decision)).rejects.toThrow(/unavailable/);
    await expect(client.query(api.orderAdjustments.moneyReviewHistory, { ...scope, paginationOpts })).rejects.toThrow(/unavailable/);
    await ownerAccess(shop.owner, true);
    await page.goto(`/dashboard/${businessId}/activity`); // Reset the owner page after its authorized revocation error.
    await client.mutation(api.orderAdjustments.approveReturn, { ...scope, lines: [{ variantId: blue, quantity: 1, sellableQuantity: 1 }], reason: 'Another actual unit received', operationId: crypto.randomUUID() });
    await client.mutation(api.orderAdjustments.restockReturn, { ...scope, lines: [{ variantId: blue, quantity: 1 }], note: 'Second unit inspected sellable', operationId: crypto.randomUUID() });
    await expect(attention).toContainText('Review external refund');
    expect(await client.query(api.orders.ownerGet, scope)).toMatchObject({ moneyReviewOpen: true, returnStatus: 'disposed', refundedPaise: 0 });
    await client.mutation(api.orderAdjustments.completeMoneyReview, decision); // Old exact retry cannot close this later case.
    await expect(attention).toContainText('Review external refund');
    await expect(client.mutation(api.orderAdjustments.completeMoneyReview, { ...decision, operationId: crypto.randomUUID() })).rejects.toThrow(/money review changed/);
    await expect(client.mutation(api.orderAdjustments.approveRefund, { ...scope, receiptId: receipt.receiptId, reviewVersion: firstReview.version, amountPaise: 50000, reason: 'Stale version cannot authorize current review', operationId: crypto.randomUUID() })).rejects.toThrow(/money review changed/);
    await expect(client.mutation(api.orderAdjustments.completeMoneyReview, { ...decision, reviewVersion: (await client.query(api.orders.ownerGet, scope)).moneyReviewVersion! })).rejects.toThrow(/different money review/);
    await attention.getByRole('link', { name: 'Open record', exact: true }).click();
    await money.getByLabel('Refund amount (INR)', { exact: true }).fill('500.00');
    await money.getByLabel('Refund approval reason', { exact: true }).fill('Explicit partial refund for the new received unit');
    await money.getByRole('button', { name: 'Approve external refund', exact: true }).click();
    await expect(money.getByRole('status')).toContainText('External refund approved');
    const approved = (await client.query(api.orders.ownerGet, scope)).refundApprovalAudit!;
    expect(await client.query(api.orders.ownerGet, scope)).toMatchObject({ moneyReviewOpen: false, pendingRefundPaise: 50000, refundedPaise: 0 });
    expect((await client.query(api.businessActivity.snapshot, { businessId, currentMinute: Date.now() })).attention.find(item => item.id === `order-${saved.orderId}`)?.reasons).toEqual(['Record approved external refund']);
    await client.mutation(api.orderAdjustments.approveReturn, { ...scope, lines: [{ variantId: red, quantity: 1, sellableQuantity: 0 }], reason: 'Last actual line received damaged later', operationId: crypto.randomUUID() });
    await client.mutation(api.orderAdjustments.disposeUnsellableReturn, { ...scope, lines: [{ variantId: red, quantity: 1 }], note: 'Last damaged unit disposition', operationId: crypto.randomUUID() });
    await client.mutation(api.orderAdjustments.approveRefund, { ...scope, receiptId: approved.receiptId, reviewVersion: approved.reviewVersion, amountPaise: approved.amountPaise, reason: approved.reason, operationId: approved.operationId });
    expect(await client.query(api.orders.ownerGet, scope)).toMatchObject({ moneyReviewOpen: true, pendingRefundPaise: 50000, refundedPaise: 0 });
    await money.getByLabel('External refund method', { exact: true }).selectOption('upi');
    await money.getByLabel('Refund reference', { exact: true }).fill('Actual partial transfer');
    await money.getByRole('button', { name: 'Record external refund', exact: true }).click();
    await expect(money.getByRole('status')).toContainText('External refund recorded');
    expect(await client.query(api.orders.ownerGet, scope)).toMatchObject({ moneyReviewOpen: true, pendingRefundPaise: 0, collectedPaise: 390125, refundedPaise: 50000, netCollectedPaise: 340125 });
    expect((await client.query(api.businessActivity.snapshot, { businessId, currentMinute: Date.now() })).attention.find(item => item.id === `order-${saved.orderId}`)?.reasons).toEqual(['Review external refund']);
    await review.getByLabel('Money review reason', { exact: true }).fill('Final explicit review: keep remaining collected payment');
    await review.getByRole('button', { name: 'Complete review with no further refund', exact: true }).click();
    await expect(review).toContainText('Money review recorded. No money movement or stock change was recorded.');
    expect((await client.query(api.orderAdjustments.moneyReviewHistory, { ...scope, paginationOpts })).page.map(row => row.outcome)).toEqual(['no_further_refund', 'refund_approved', 'no_further_refund']);
    const final = await client.query(api.orders.ownerGet, scope);
    expect(final).toMatchObject({ moneyReviewOpen: false, collectedPaise: 390125, refundedPaise: 50000, netCollectedPaise: 340125, receipt: original.receipt, items: original.items });
    expect((await client.query(api.orderAdjustments.orderRefundHistory, { ...scope, paginationOpts })).page.map(row => row.amountPaise)).toEqual([50000]);
    expect(await client.query(api.stock.get, { businessId, productId: product.productId, variantId: blue })).toMatchObject({ allocatedQuantity: 4, committedQuantity: 0 });
    expect(await client.query(api.stock.get, { businessId, productId: product.productId, variantId: red })).toMatchObject({ allocatedQuantity: 4, committedQuantity: 0 });
    expect(JSON.stringify(await anonymous.query(api.orders.privateView, { ...scope, token }))).not.toMatch(/PRIVATE|actorId|operationId|Money review|reason|reviewVersion/);
    await review.getByRole('button', { name: 'Money review history', exact: true }).click();
    await expect(review.getByText('Final explicit review: keep remaining collected payment', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await others.close(); }
});

test('recording the full receipt after goods disposition opens money review and explicit decisions create no fictitious outflow', async ({ page, request }) => {
  test.setTimeout(90_000);
  const { client, businessId, product, hostname } = await prepare(page, request, 'late-return-receipt.localhost');
  await client.mutation(api.orders.saveSettings, { businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Counter' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), paginationOpts = { numItems: 20, cursor: null };
  async function save(index: number) {
    const token = await anonymous.action(api.orderLinks.prepare, {});
    const saved = await anonymous.action(api.orderLinks.submit, { businessId, hostname, token, items: [{ productId: product.productId, variantId: product.variants[index].id, quantity: 1, expectedUnitPricePaise: index ? 150025 : 120050 }], shopperName: 'Separate receipt review', phone: '9876543210', pickupArrangement: 'Counter' });
    const scope = { businessId, orderId: saved.orderId };
    await client.mutation(api.orders.accept, scope);
    return { ...scope, token };
  }
  const first = await save(0), scope = { businessId, orderId: first.orderId };
  await client.mutation(api.orders.fulfill, scope);
  await client.mutation(api.orderAdjustments.approveReturn, { ...scope, lines: [{ variantId: product.variants[0].id, quantity: 1, sellableQuantity: 0 }], reason: 'Unpaid fulfilled unit received damaged', operationId: crypto.randomUUID() });
  await client.mutation(api.orderAdjustments.disposeUnsellableReturn, { ...scope, note: 'Actual damaged goods disposition', operationId: crypto.randomUUID() });
  expect(await client.query(api.orders.ownerGet, scope)).toMatchObject({ moneyReviewVersion: null, moneyReviewOpen: false, returnStatus: 'disposed', collectedPaise: 0 });
  const receipt = await client.mutation(api.orders.recordReceipt, { ...scope, amountPaise: 120050, method: 'cash', reference: 'Actual full receipt after return inspection', note: '', operationId: crypto.randomUUID() });
  const paid = await client.query(api.orders.ownerGet, scope);
  expect(paid).toMatchObject({ moneyReviewOpen: true, returnStatus: 'disposed', collectedPaise: 120050, refundedPaise: 0 });
  expect((await client.query(api.businessActivity.snapshot, { businessId, currentMinute: Date.now() })).attention.find(item => item.id === `order-${first.orderId}`)?.reasons).toEqual(['Review external refund']);
  const second = await save(1), secondScope = { businessId, orderId: second.orderId };
  const otherReceipt = await client.mutation(api.orders.recordReceipt, { ...secondScope, amountPaise: 150025, method: 'cash', reference: 'Another original receipt', note: '', operationId: crypto.randomUUID() });
  const decision = { ...scope, receiptId: receipt.receiptId, reviewVersion: paid.moneyReviewVersion!, reason: 'Explicitly reviewed inspected wear; keep payment', operationId: crypto.randomUUID() };
  await expect(client.mutation(api.orderAdjustments.completeMoneyReview, { ...decision, receiptId: otherReceipt.receiptId })).rejects.toThrow(/original receipt/);
  await expect(client.mutation(api.orderAdjustments.completeMoneyReview, { ...decision, reason: '   ' })).rejects.toThrow(/reason/);
  await client.mutation(api.orderAdjustments.completeMoneyReview, decision);
  await expect(client.mutation(api.orderAdjustments.completeMoneyReview, { ...decision, operationId: crypto.randomUUID() })).rejects.toThrow(/already completed/);
  await anonymous.mutation(api.orderAdjustments.requestCancellation, { ...secondScope, token: second.token, reason: 'Ask owner to cancel before fulfillment' });
  await client.mutation(api.orderAdjustments.resolveCancellation, { ...secondScope, decision: 'confirm', reason: 'Owner confirms independently of payment', operationId: crypto.randomUUID() });
  const cancelled = await client.query(api.orders.ownerGet, secondScope);
  expect(cancelled.moneyReviewOpen).toBe(true);
  await client.mutation(api.orderAdjustments.completeMoneyReview, { ...secondScope, receiptId: otherReceipt.receiptId, reviewVersion: cancelled.moneyReviewVersion!, reason: 'Explicit retained payment decision after cancellation', operationId: crypto.randomUUID() });
  for (const order of [scope, secondScope]) {
    expect((await client.query(api.orderAdjustments.orderRefundHistory, { ...order, paginationOpts })).page).toHaveLength(0);
    expect((await client.query(api.orders.ownerGet, order)).moneyReviewOpen).toBe(false);
  }
  const today = new Date().toISOString().slice(0, 10);
  expect(await client.query(api.recordedFinances.report, { businessId, fromDate: today, throughDate: today, source: 'website', method: 'all' })).toMatchObject({ complete: true, totals: { collectedPaise: 270075, refundedPaise: 0, netPaise: 270075, outstandingPaise: 0 } });
  for (const variant of product.variants) expect(await client.query(api.stock.get, { businessId, productId: product.productId, variantId: variant.id })).toMatchObject({ allocatedQuantity: variant.id === product.variants[0].id ? 4 : 5, committedQuantity: 0 });
});

test('a later paid cancellation after a legacy return approval stays in money attention after goods close', async ({ page, request }) => {
  test.setTimeout(150_000);
  const { orderGeneration } = await import('./order-upgrade');
  const { client, businessId, product, hostname } = await prepare(page, request, 'legacy-later-cancellation.localhost');
  await client.mutation(api.orders.saveSettings, { businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Counter' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), token = await anonymous.action(api.orderLinks.prepare, {});
  let scope: { businessId: typeof businessId; orderId: Id<'orders'> }, approval: { receiptId: Id<'orderReceipts'>; amountPaise: number; reason: string; operationId: string }, approved: { approvedAt: number };
  await orderGeneration(client, 'legacy');
  try {
    const saved = await anonymous.action(api.orderLinks.submit, { businessId, hostname, token, items: [{ productId: product.productId, variantId: product.variants[0].id, quantity: 1, expectedUnitPricePaise: 120050 }], shopperName: 'Later legacy cancellation', phone: '9876543210', pickupArrangement: 'Counter' });
    scope = { businessId, orderId: saved.orderId };
    await client.mutation(api.orders.accept, scope);
    const receipt = await client.mutation(api.orders.recordReceipt, { ...scope, amountPaise: 120050, method: 'cash', reference: 'Legacy permanent receipt', note: '', operationId: crypto.randomUUID() });
    await client.mutation(api.orders.fulfill, scope);
    await client.mutation(api.orderAdjustments.approveReturn, { ...scope, reason: 'Original full returned unit', operationId: crypto.randomUUID() });
    approval = { receiptId: receipt.receiptId, amountPaise: 120050, reason: 'Original full refund approval', operationId: crypto.randomUUID() };
    approved = await client.mutation(api.orderAdjustments.approveRefund, { ...scope, ...approval });
    await client.mutation(api.orderAdjustments.recordRefund, { ...scope, amountPaise: 120050, method: 'upi', reference: 'Actual original transfer', note: '', operationId: crypto.randomUUID() });
  } finally { await orderGeneration(client, 'current'); }
  while (!(await client.mutation(api.businessActivity.prepare, { businessId })).done) { /* Complete the actual indexed upgrade before the later decision. */ }
  const before = await client.query(api.orders.ownerGet, scope!);
  expect(before).toMatchObject({ moneyReviewOpen: false, collectedPaise: 120050, refundedPaise: 120050, pendingRefundPaise: 0 });
  await anonymous.mutation(api.orderAdjustments.requestCancellation, { ...scope!, token, reason: 'Later cancellation needs its own explicit review' });
  const cancellation = { ...scope!, decision: 'confirm' as const, reason: 'Confirm the later cancellation separately', operationId: crypto.randomUUID() };
  const resolved = await client.mutation(api.orderAdjustments.resolveCancellation, cancellation);
  const cancelled = await client.query(api.orders.ownerGet, scope!);
  expect(cancelled).toMatchObject({ moneyReviewOpen: true, cancellationResolvedAt: resolved.resolvedAt });
  await client.mutation(api.orderAdjustments.restockReturn, { ...scope!, note: 'Actual original unit inspected sellable', operationId: crypto.randomUUID() });
  expect(await client.mutation(api.orderAdjustments.approveRefund, { ...scope!, ...approval! })).toEqual(approved!);
  expect(await client.mutation(api.orderAdjustments.resolveCancellation, cancellation)).toEqual(resolved);
  const after = await client.query(api.orders.ownerGet, scope!);
  expect(after).toMatchObject({ moneyReviewOpen: true, returnStatus: 'restocked', receipt: before.receipt, collectedPaise: 120050, refundedPaise: 120050, pendingRefundPaise: 0 });
  expect((await client.query(api.businessActivity.snapshot, { businessId, currentMinute: Date.now() })).attention.find(item => item.id === `order-${scope!.orderId}`)?.reasons).toEqual(['Review external refund']);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/dashboard/${businessId}/activity`);
  const attention = page.getByRole('article', { name: `Attention order-${scope!.orderId}`, exact: true });
  await expect(attention).toContainText('Review external refund');
  await attention.getByRole('link', { name: 'Open record', exact: true }).click();
  const review = page.getByRole('region', { name: 'Money review', exact: true });
  await review.getByLabel('Money review reason', { exact: true }).fill('Cancellation reviewed; the original receipt was already fully refunded');
  await review.getByRole('button', { name: 'Complete review with no further refund', exact: true }).click();
  await expect(review).toContainText('Money review recorded. No money movement or stock change was recorded.');
  expect(await client.query(api.orders.ownerGet, scope!)).toMatchObject({ moneyReviewOpen: false, receipt: before.receipt, collectedPaise: 120050, refundedPaise: 120050 });
  expect((await client.query(api.orderAdjustments.orderRefundHistory, { ...scope!, paginationOpts: { numItems: 20, cursor: null } })).page).toHaveLength(1);
  expect(await client.query(api.stock.get, { businessId, productId: product.productId, variantId: product.variants[0].id })).toMatchObject({ allocatedQuantity: 5, committedQuantity: 0 });
  await page.goto(`/dashboard/${businessId}/activity`);
  await expect(attention).toHaveCount(0);
});

test('saved legacy full approvals survive selective disposition and their exact retries after upgrading the real backend', async ({ page, request }) => {
  test.setTimeout(150_000);
  const { orderGeneration } = await import('./order-upgrade');
  const shop = await prepare(page, request, 'legacy-return-upgrade.localhost');
  const { client, businessId, product, hostname } = shop;
  await client.mutation(api.orders.saveSettings, { businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Counter' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), token = await anonymous.action(api.orderLinks.prepare, {});
  await orderGeneration(client, 'legacy');
  let scope: { businessId: typeof businessId; orderId: Id<'orders'> }, original: Awaited<ReturnType<typeof client.query<typeof api.orders.ownerGet>>>;
  let returnApproval: { reason: string; operationId: string }, refundApproval: { receiptId: Id<'orderReceipts'>; amountPaise: number; reason: string; operationId: string };
  let oldReturn: { approvedAt: number }, oldRefund: { approvedAt: number };
  try {
    const saved = await anonymous.action(api.orderLinks.submit, { businessId, hostname, token, items: product.variants.map((variant, i) => ({ productId: product.productId, variantId: variant.id, quantity: 1, expectedUnitPricePaise: i ? 150025 : 120050 })), shopperName: 'Legacy approval shopper', phone: '9876543210', pickupArrangement: 'Counter' });
    scope = { businessId, orderId: saved.orderId };
    await client.mutation(api.orders.accept, scope);
    const receipt = await client.mutation(api.orders.recordReceipt, { ...scope, amountPaise: 270075, method: 'cash', reference: 'Old permanent receipt', note: '', operationId: crypto.randomUUID() });
    await client.mutation(api.orders.fulfill, scope);
    original = await client.query(api.orders.ownerGet, scope);
    returnApproval = { reason: 'Legacy full merchandise return', operationId: crypto.randomUUID() };
    refundApproval = { receiptId: receipt.receiptId, amountPaise: 270075, reason: 'Legacy approved full refund', operationId: crypto.randomUUID() };
    oldReturn = await client.mutation(api.orderAdjustments.approveReturn, { ...scope, ...returnApproval });
    oldRefund = await client.mutation(api.orderAdjustments.approveRefund, { ...scope, ...refundApproval });
  } finally { await orderGeneration(client, 'current'); }
  await client.mutation(api.orderAdjustments.restockReturn, { ...scope!, lines: [{ variantId: product.variants[0].id, quantity: 1 }], note: 'Only this old approved line was received sellable', operationId: crypto.randomUUID() });
  expect(await client.mutation(api.orderAdjustments.approveReturn, { ...scope!, ...returnApproval! })).toEqual(oldReturn!);
  expect(await client.mutation(api.orderAdjustments.approveRefund, { ...scope!, ...refundApproval! })).toEqual(oldRefund!);
  const classification = { ...scope!, lines: [{ variantId: product.variants[1].id, sellableQuantity: 0 }], note: 'Legacy returned red shirt inspected damaged', operationId: crypto.randomUUID() };
  expect(await client.mutation(api.orderAdjustments.classifyReturn, classification)).toEqual(await client.mutation(api.orderAdjustments.classifyReturn, classification));
  await client.mutation(api.orderAdjustments.disposeUnsellableReturn, { ...scope!, lines: [{ variantId: product.variants[1].id, quantity: 1 }], note: 'Damaged original return disposed', operationId: crypto.randomUUID() });
  expect(await client.query(api.orders.ownerGet, scope!)).toMatchObject({ moneyReviewOpen: false, pendingRefundPaise: 270075 });
  await client.mutation(api.orderAdjustments.recordRefund, { ...scope!, amountPaise: 270075, method: 'upi', reference: '', note: '', operationId: crypto.randomUUID() });
  const after = await client.query(api.orders.ownerGet, scope!);
  expect(after).toMatchObject({ moneyReviewOpen: false, items: original!.items, receipt: original!.receipt, receiptAudit: original!.receiptAudit, collectedPaise: 270075, refundedPaise: 270075, netCollectedPaise: 0, returnStatus: 'disposed' });
  expect(await client.query(api.stock.get, { businessId, productId: product.productId, variantId: product.variants[0].id })).toMatchObject({ allocatedQuantity: 5 });
  expect(await client.query(api.stock.get, { businessId, productId: product.productId, variantId: product.variants[1].id })).toMatchObject({ allocatedQuantity: 4 });
  const history = await client.query(api.orderAdjustments.returnHistory, { ...scope!, paginationOpts: { numItems: 20, cursor: null } });
  expect(history.page.filter(row => row.kind === 'approval')).toMatchObject([{ reason: returnApproval!.reason, at: oldReturn!.approvedAt, operationId: returnApproval!.operationId }]);
  const approvals = await client.query(api.orderAdjustments.refundApprovalHistory, { ...scope!, paginationOpts: { numItems: 20, cursor: null } });
  expect(approvals.page).toMatchObject([{ operationId: refundApproval!.operationId, approvedAt: oldRefund!.approvedAt, recorded: true }]);
  const events = await client.query(api.businessActivity.history, { businessId, kind: 'order', paginationOpts: { numItems: 50, cursor: null } });
  expect(events.page.filter(row => row.event === 'External refund approved')).toMatchObject([{ at: oldRefund!.approvedAt, amountPaise: 270075 }]);
});

test('refund summaries stay exact beyond twenty entries and an older unrecorded approval remains actionable through pagination', async ({ page, request }) => {
  test.setTimeout(150_000);
  const shop = await prepare(page, request, 'refund-history-pages.localhost');
  const { client, businessId, product, hostname } = shop;
  await client.mutation(api.orders.saveSettings, { businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Counter' });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), token = await anonymous.action(api.orderLinks.prepare, {});
  const saved = await anonymous.action(api.orderLinks.submit, { businessId, hostname, token, items: [{ productId: product.productId, variantId: product.variants[0].id, quantity: 1, expectedUnitPricePaise: 120050 }], shopperName: 'Long refund history', phone: '9876543210', pickupArrangement: 'Counter' });
  const scope = { businessId, orderId: saved.orderId };
  await client.mutation(api.orders.accept, scope);
  const receipt = await client.mutation(api.orders.recordReceipt, { ...scope, amountPaise: 120050, method: 'cash', reference: '', note: '', operationId: crypto.randomUUID() });
  await client.mutation(api.orders.fulfill, scope);
  await client.mutation(api.orderAdjustments.approveReturn, { ...scope, reason: 'Full received return; money reviewed separately', operationId: crypto.randomUUID() });
  const approval = { ...scope, receiptId: receipt.receiptId, amountPaise: 1, reason: 'Earliest unrecorded approval', operationId: crypto.randomUUID() };
  await client.mutation(api.orderAdjustments.approveRefund, approval);
  for (let i = 0; i < 22; i++) {
    const operationId = crypto.randomUUID();
    await client.mutation(api.orderAdjustments.approveRefund, { ...approval, operationId, reason: `Actual small refund ${i}` });
    await client.mutation(api.orderAdjustments.recordRefund, { ...scope, approvalOperationId: operationId, amountPaise: 1, method: i % 2 ? 'upi' : 'cash', reference: `Transfer ${i}`, note: 'PRIVATE financial detail', operationId: crypto.randomUUID() });
  }
  const before = await client.query(api.orders.ownerGet, scope);
  expect(before).toMatchObject({ collectedPaise: 120050, refundedPaise: 22, netCollectedPaise: 120028, pendingRefundPaise: 1, refundsComplete: false });
  expect(before.refunds).toHaveLength(20);
  const privateBefore = await anonymous.query(api.orders.privateView, { ...scope, token });
  expect(privateBefore).toMatchObject({ refundedPaise: 22, refundsComplete: false, pendingRefundPaise: 1 });
  expect(JSON.stringify(privateBefore)).not.toMatch(/PRIVATE|operationId|actorId|receiptId/);
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/dashboard/${businessId}/orders/${saved.orderId}`);
  const refund = page.getByRole('region', { name: 'External order refund', exact: true });
  await refund.getByRole('button', { name: 'Load more refund approvals', exact: true }).click();
  await expect(refund.getByRole('combobox', { name: 'Approved refund to record', exact: true })).toContainText('Earliest unrecorded approval');
  await refund.getByRole('button', { name: 'Record external refund', exact: true }).click();
  await expect(refund.getByRole('status')).toContainText('External refund recorded');
  const after = await client.query(api.orders.ownerGet, scope);
  expect(after).toMatchObject({ collectedPaise: 120050, refundedPaise: 23, netCollectedPaise: 120027, pendingRefundPaise: 0 });
  const customerId = await client.mutation(api.customers.create, { businessId, name: 'Long refund history', phone: '', email: '', notes: '' });
  await client.mutation(api.customerHistory.change, { businessId, customerId, recordId: saved.orderId, kind: 'order', expectedVersion: 0, requestKey: crypto.randomUUID() });
  expect(await client.query(api.customerHistory.spending, { businessId, customerId })).toMatchObject({ collectedPaise: 120050, refundedPaise: 23, netPaise: 120027 });
  const today = new Date().toISOString().slice(0, 10);
  expect(await client.query(api.recordedFinances.report, { businessId, fromDate: today, throughDate: today, source: 'website', method: 'all' })).toMatchObject({ complete: true, totals: { collectedPaise: 120050, refundedPaise: 23, netPaise: 120027 } });
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    const result: { page: { _id: string }[]; isDone: boolean; continueCursor: string } = await client.query(api.orderAdjustments.orderRefundHistory, { ...scope, paginationOpts: { numItems: 7, cursor } });
    ids.push(...result.page.map(row => row._id)); cursor = result.isDone ? null : result.continueCursor;
  } while (cursor);
  expect(ids).toHaveLength(23); expect(new Set(ids).size).toBe(23);
  expect(await client.query(api.stock.get, { businessId, productId: product.productId, variantId: product.variants[0].id })).toMatchObject({ allocatedQuantity: 4, committedQuantity: 0 });
});
