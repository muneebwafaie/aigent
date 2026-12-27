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

test('delivery totals reconcile known charges, provisional quotes and actual receipts or refunds in finances and customer history', async ({ page, request }) => {
  test.setTimeout(180_000);
  const shop = await prepare(page, request, 'delivery-finances.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Pickup desk' });
  await shop.client.mutation(api.delivery.saveSettings, { businessId: shop.businessId, enabled: true, pinCodes: ['560001'], feePaise: 5000 });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), paginationOpts = { numItems: 20, cursor: null };
  async function save(name: string, pinCode: string) {
    const token = await anonymous.action(api.orderLinks.prepare, {});
    const saved = await anonymous.action(api.orderLinks.submit, { businessId: shop.businessId, hostname: shop.hostname, token,
      items: [{ productId: shop.product.productId, variantId: shop.product.variants[0].id, quantity: 1, expectedUnitPricePaise: 120050 }], shopperName: name, phone: '9876543210', pickupArrangement: '',
      delivery: { address: '31 Reporting Road', pinCode, expectedFeePaise: pinCode === '560001' ? 5000 : null } });
    const orderRef = { businessId: shop.businessId, orderId: saved.orderId };
    await shop.client.mutation(api.orders.accept, orderRef);
    return { orderRef, access: { ...orderRef, token } };
  }
  const standard = await save('Finance standard shopper', '560001'), revised = await save('Finance revised shopper', '110001'), pending = await save('Finance pending shopper', '110001');
  const offer = (orderRef: typeof standard.orderRef, feePaise: number) => shop.client.mutation(api.delivery.offerQuote, { ...orderRef, expectedQuoteId: null, feePaise, reason: 'Approved exceptional delivery address.', operationId: crypto.randomUUID() });
  const revisedQuote = await offer(revised.orderRef, 7500), pendingQuote = await offer(pending.orderRef, 10000);
  await anonymous.mutation(api.delivery.agree, { ...revised.access, quoteId: revisedQuote.quoteId });
  const original = await anonymous.query(api.orders.privateView, pending.access);
  const today = new Date().toISOString().slice(0, 10), filters = { businessId: shop.businessId, fromDate: today, throughDate: today, source: 'website' as const, method: 'all' as const };
  const report = () => shop.client.query(api.recordedFinances.report, filters);
  expect(await report()).toMatchObject({ complete: true, totals: { valuePaise: 252600, outstandingPaise: 252600, collectedPaise: 0, refundedPaise: 0 }, orders: { unresolvedDeliveryCount: 1, provisionalValuePaise: 130050 } });
  await expect(shop.client.mutation(api.orders.recordReceipt, { ...pending.orderRef, amountPaise: 130050, method: 'other', reference: '', note: '', operationId: crypto.randomUUID() }).then(() => true)).rejects.toThrow(/delivery.*agreement/);
  const customerId = await shop.client.mutation(api.customers.create, { businessId: shop.businessId, name: 'Deliberately associated delivery history', phone: '9876543210', email: '', notes: '' });
  for (const order of [standard, revised, pending]) await shop.client.mutation(api.customerHistory.change, { businessId: shop.businessId, customerId, kind: 'order', recordId: order.orderRef.orderId, expectedVersion: 0, requestKey: crypto.randomUUID() });
  const scope = { businessId: shop.businessId, customerId };
  const historyBefore = (await shop.client.query(api.customerHistory.list, { ...scope, paginationOpts })).page.find(record => record.recordId === pending.orderRef.orderId)!;
  expect(historyBefore).toMatchObject({ deliveryPending: true, valuePaise: 130050, uncollectedPaise: 0, collectedPaise: 0 });
  expect(await shop.client.query(api.customerHistory.spending, scope)).toMatchObject({ uncollectedPaise: 252600, unresolvedDeliveryCount: 1, collectedPaise: 0 });
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/dashboard/${shop.businessId}/finances`);
  await text(page.getByLabel('Recorded value', { exact: true }), '₹2,526.00');
  await text(page.getByLabel('Outstanding', { exact: true }), '₹2,526.00');
  await text(page.getByLabel('Unresolved delivery requests', { exact: true }), '1');
  await text(page.getByLabel('Provisional order value', { exact: true }), '₹1,300.50');
  await page.getByLabel('Payment method', { exact: true }).selectOption('cash');
  await text(page.getByLabel('Provisional order value', { exact: true }), 'Not attributed by method');
  await page.goto(`/dashboard/${shop.businessId}/customers/${customerId}`);
  const entry = page.getByRole('article', { name: `History record ${pending.orderRef.orderId}`, exact: true });
  await containsText(entry, 'Provisional order amount; delivery unresolved: ₹1,300.50');
  await containsText(entry, 'Uncollected value: ₹0.00');
  shop.client = await directClient(page);
  const receipt = (orderRef: typeof standard.orderRef, amountPaise: number, method: 'cash' | 'upi' | 'other') => shop.client.mutation(api.orders.recordReceipt, { ...orderRef, amountPaise, method, reference: 'Scripted reporting receipt', note: 'No real transfer', operationId: crypto.randomUUID() });
  const standardReceipt = await receipt(standard.orderRef, 125050, 'cash'); await receipt(revised.orderRef, 127550, 'upi');
  await anonymous.mutation(api.orderAdjustments.requestCancellation, { ...standard.access, reason: 'Please cancel and review the full refund.' });
  await shop.client.mutation(api.orderAdjustments.resolveCancellation, { ...standard.orderRef, decision: 'confirm', reason: 'Confirmed before fulfillment.', operationId: crypto.randomUUID() });
  await shop.client.mutation(api.orderAdjustments.approveRefund, { ...standard.orderRef, receiptId: standardReceipt.receiptId, amountPaise: 125050, reason: 'Full receipt-backed refund.', operationId: crypto.randomUUID() });
  await shop.client.mutation(api.orderAdjustments.recordRefund, { ...standard.orderRef, amountPaise: 125050, method: 'cash', reference: 'Scripted refund', note: 'No real transfer', operationId: crypto.randomUUID() });
  expect(await report()).toMatchObject({ totals: { valuePaise: 252600, outstandingPaise: 0, collectedPaise: 252600, refundedPaise: 125050, netPaise: 127550 }, orders: { unresolvedDeliveryCount: 1, provisionalValuePaise: 130050 } });
  await anonymous.mutation(api.delivery.agree, { ...pending.access, quoteId: pendingQuote.quoteId });
  expect(await report()).toMatchObject({ totals: { valuePaise: 382650, outstandingPaise: 130050, collectedPaise: 252600 }, orders: { unresolvedDeliveryCount: 0, provisionalValuePaise: 0 } });
  await receipt(pending.orderRef, 130050, 'other');
  expect(await report()).toMatchObject({ totals: { valuePaise: 382650, outstandingPaise: 0, collectedPaise: 382650, refundedPaise: 125050, netPaise: 257600 } });
  expect((await shop.client.query(api.recordedFinances.report, { ...filters, method: 'cash' })).totals).toMatchObject({ valuePaise: null, outstandingPaise: null, collectedPaise: 125050, refundedPaise: 125050, netPaise: 0 });
  expect(await shop.client.query(api.customerHistory.spending, scope)).toMatchObject({ unresolvedDeliveryCount: 0, uncollectedPaise: 0, collectedPaise: 382650, refundedPaise: 125050, netPaise: 257600 });
  expect((await shop.client.query(api.customerHistory.list, { ...scope, paginationOpts })).page.find(record => record.recordId === pending.orderRef.orderId)).toMatchObject({ createdAt: historyBefore.createdAt, deliveryPending: false, valuePaise: 130050, collectedPaise: 130050 });
  expect(await anonymous.query(api.orders.privateView, pending.access)).toMatchObject({ submittedAt: original!.submittedAt, source: 'website', items: original!.items, totalPaise: 130050, collectedPaise: 130050 });
  expect(await shop.client.query(api.analytics.conversions, { businessId: shop.businessId, days: 30, throughDay: Math.floor(Date.now() / 86_400_000), workflow: 'orders' })).toMatchObject({ count: 3 });
  await page.goto(`/dashboard/${shop.businessId}/finances`);
  await text(page.getByLabel('Recorded value', { exact: true }), '₹3,826.50');
  await text(page.getByLabel('Gross collected', { exact: true }), '₹3,826.50');
  await text(page.getByLabel('Refunds', { exact: true }), '₹1,250.50');
  await text(page.getByLabel('Net money movement', { exact: true }), '₹2,576.00');
  await text(page.getByLabel('Outstanding', { exact: true }), '₹0.00');
  await text(page.getByLabel('Unresolved delivery requests', { exact: true }), '0');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
