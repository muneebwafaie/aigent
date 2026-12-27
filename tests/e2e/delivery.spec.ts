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

test('owner sets delivery PIN coverage and shopper saves a standard-fee request without committing stock', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, request, 'delivery-standard.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Collect at counter' });
  await page.goto(`/dashboard/${shop.businessId}`);
  const settings = page.getByRole('region', { name: 'Delivery settings', exact: true });
  await settings.getByLabel('Offer retailer-arranged delivery').check();
  await settings.getByLabel('Covered PIN codes').fill('560001, 560002');
  await settings.getByLabel('Standard delivery fee (INR)').fill('50.25');
  await settings.getByRole('button', { name: 'Save delivery settings', exact: true }).click();
  await containsText(settings.getByRole('status'), 'Delivery settings saved.');
  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await visitors.newPage();
    await visitor.goto(`http://${shop.hostname}:3000`);
    const product = visitor.getByRole('article', { name: 'Pickup linen', exact: true });
    await product.getByLabel('Size and color').selectOption({ label: 'M · Blue' });
    await product.getByRole('button', { name: 'Add to cart' }).click();
    const cart = visitor.getByRole('region', { name: 'Pickup cart', exact: true });
    await cart.getByLabel('Your name').fill('Standard delivery shopper');
    await cart.getByLabel('Phone number').fill('9876543210');
    await cart.getByLabel('Receive your order').selectOption('delivery');
    await cart.getByLabel('Delivery address', { exact: true }).fill('42 Pilot Road, Bengaluru');
    await cart.getByLabel('Delivery PIN code', { exact: true }).fill('560001');
    await containsText(cart, 'Delivery fee: ₹50.25');
    await containsText(cart, 'Total including delivery: ₹1,250.75');
    await cart.getByRole('button', { name: 'Save delivery request', exact: true }).click();
    const href = await privateHref(visitor.getByRole('link', { name: 'Save your private order link', exact: true }));
    await openPrivate(visitor, new URL(href!, visitor.url()).href);
    await containsText(visitor.locator('main'), 'Delivery: standard fee');
    await text(visitor.getByLabel('Order total', { exact: true }), '₹1,250.75');
    await containsText(visitor.locator('main'), '42 Pilot Road, Bengaluru');
    await containsText(visitor.locator('main'), 'Acceptance: requested');
    await containsText(visitor.locator('main'), 'Payment: unpaid');
    const saved = (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0];
    expect(saved).toMatchObject({ totalPaise: 125075, subtotalPaise: 120050, source: 'website', acceptanceStatus: 'requested', fulfillmentStatus: 'unfulfilled', paymentStatus: 'unpaid' });
    const ref = { businessId: shop.businessId, productId: shop.product.productId, variantId: shop.product.variants[0].id };
    expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: 5, committedQuantity: 0, availableQuantity: 5 });
    await settings.getByLabel('Standard delivery fee (INR)').fill('99');
    await settings.getByRole('button', { name: 'Save delivery settings', exact: true }).click();
    await containsText(settings.getByRole('status'), 'Delivery settings saved.');
    await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543211', pickupInstructions: 'New counter' });
    await reloadPrivate(visitor);
    await text(visitor.getByLabel('Order total', { exact: true }), '₹1,250.75');
    const after = (await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0];
    expect(after).toEqual(saved);
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await visitors.close(); }
});

test('outside coverage requires explicit approval and agreement to the current quote before receipt or fulfillment', async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, request, 'delivery-quote.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Pickup desk' });
  await shop.client.mutation(api.delivery.saveSettings, { businessId: shop.businessId, enabled: true, pinCodes: ['560001'], feePaise: 5025 });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await visitors.newPage();
    await visitor.goto(`http://${shop.hostname}:3000`);
    const product = visitor.getByRole('article', { name: 'Pickup linen', exact: true });
    await product.getByLabel('Size and color').selectOption({ label: 'M · Blue' });
    await product.getByRole('button', { name: 'Add to cart' }).click();
    const cart = visitor.getByRole('region', { name: 'Pickup cart', exact: true });
    await cart.getByLabel('Your name').fill('Exceptional delivery shopper'); await cart.getByLabel('Phone number').fill('9876543210');
    await cart.getByLabel('Receive your order').selectOption('delivery');
    await cart.getByLabel('Delivery address', { exact: true }).fill('7 Exceptional Street, New Delhi');
    await cart.getByLabel('Delivery PIN code', { exact: true }).fill('110001');
    await containsText(cart, 'Outside standard coverage');
    await cart.getByRole('button', { name: 'Save delivery request', exact: true }).click();
    const href = await privateHref(visitor.getByRole('link', { name: 'Save your private order link', exact: true }));
    const access = Object.fromEntries(new URLSearchParams(new URL(href!, visitor.url()).hash.slice(1))) as { businessId: string; orderId: string; token: string };
    await openPrivate(visitor, new URL(href!, visitor.url()).href);
    await containsText(visitor.locator('main'), 'Delivery: awaiting quote');
    await containsText(visitor.locator('main'), 'Provisional');
    const initial = await anonymous.query(api.orders.privateView, access);
    const orderId = initial!.orderId, orderRef = { businessId: shop.businessId, orderId };
    const ref = { businessId: shop.businessId, productId: shop.product.productId, variantId: shop.product.variants[0].id };
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/dashboard/${shop.businessId}`);
    const record = page.getByRole('article', { name: 'Order for Exceptional delivery shopper', exact: true });
    await record.getByRole('button', { name: 'Accept request', exact: true }).click();
    await containsText(record, 'Acceptance: accepted');
    await containsText(visitor.locator('main'), 'Delivery: awaiting quote');
    const beforeQuote = await shop.client.query(api.stock.get, ref);
    expect(beforeQuote).toMatchObject({ allocatedQuantity: 5, committedQuantity: 1, availableQuantity: 4 });
    const receipt = { ...orderRef, amountPaise: 120050, method: 'cash' as const, note: '', reference: '', operationId: crypto.randomUUID() };
    await expect(shop.client.mutation(api.orders.recordReceipt, receipt).then(() => true)).rejects.toThrow(/delivery.*agreement/);
    await expect(shop.client.mutation(api.orders.fulfill, orderRef).then(() => true)).rejects.toThrow(/delivery.*agreement/);
    await visible(record.getByLabel('Quoted delivery fee (INR)', { exact: true }));
    await record.getByLabel('Quoted delivery fee (INR)', { exact: true }).fill('75.50');
    await record.getByLabel('Delivery quote explanation', { exact: true }).fill('Retailer approves this exceptional address.');
    await record.getByRole('button', { name: 'Approve delivery and offer quote', exact: true }).click();
    await containsText(visitor.locator('main'), 'Delivery: awaiting agreement');
    await text(visitor.getByLabel('Order total', { exact: true }), '₹1,276.00');
    const first = await anonymous.query(api.orders.privateView, access);
    await expect(shop.client.mutation(api.orders.recordReceipt, { ...receipt, amountPaise: 127600 }).then(() => true)).rejects.toThrow(/delivery.*agreement/);
    await count(record.getByRole('button', { name: 'Record full external payment', exact: true }), 0);
    await record.getByLabel('Quoted delivery fee (INR)', { exact: true }).fill('100.75');
    await record.getByLabel('Delivery quote explanation', { exact: true }).fill('Revised route quote; please review the new total.');
    await record.getByRole('button', { name: 'Approve delivery and offer quote', exact: true }).click();
    await text(visitor.getByLabel('Order total', { exact: true }), '₹1,301.25');
    const current = await anonymous.query(api.orders.privateView, access);
    await expect(anonymous.mutation(api.delivery.agree, { ...access, quoteId: first!.delivery!.quoteId! }).then(() => true)).rejects.toThrow(/changed|current quote/);
    await visitor.getByRole('button', { name: 'Agree to delivery quote', exact: true }).click();
    await containsText(visitor.locator('main'), 'Delivery: agreed');
    await containsText(record, 'Delivery: agreed');
    const agreed = await anonymous.query(api.orders.privateView, access);
    await Promise.all([anonymous.mutation(api.delivery.agree, { ...access, quoteId: current!.delivery!.quoteId! }), anonymous.mutation(api.delivery.agree, { ...access, quoteId: current!.delivery!.quoteId! })]);
    expect((await anonymous.query(api.orders.privateView, access))?.delivery).toEqual(agreed?.delivery);
    expect(await shop.client.query(api.stock.get, ref)).toEqual(beforeQuote);
    await containsText(record, 'Revised route quote; please review the new total.');
    await record.getByRole('button', { name: 'Record full external payment', exact: true }).click();
    await containsText(record, 'Payment: paid'); await containsText(visitor.locator('main'), 'Payment: paid');
    await text(visitor.getByLabel('Collected amount', { exact: true }), '₹1,301.25');
    await expect(shop.client.mutation(api.delivery.offerQuote, { ...orderRef, expectedQuoteId: current!.delivery!.quoteId!, feePaise: 1, reason: 'Attempt repricing', operationId: crypto.randomUUID() }).then(() => true)).rejects.toThrow(/final|receipt|paid|agreed/);
    await record.getByRole('button', { name: 'Mark fulfilled', exact: true }).click();
    await containsText(visitor.locator('main'), 'Fulfillment: fulfilled');
    await reloadPrivate(visitor); await containsText(visitor.locator('main'), 'Delivery: agreed');
    const final = await anonymous.query(api.orders.privateView, access);
    expect(final).toMatchObject({ items: initial!.items, submittedAt: initial!.submittedAt, source: 'website', totalPaise: 130125, subtotalPaise: 120050, acceptanceStatus: 'accepted', paymentStatus: 'paid', fulfillmentStatus: 'fulfilled', collectedPaise: 130125, outstandingPaise: 0 });
    const history = await shop.client.query(api.delivery.history, { ...orderRef, paginationOpts: { numItems: 20, cursor: null } });
    expect(history.page.map(quote => [quote.feePaise, quote.totalPaise, !!quote.agreedAt])).toEqual([[10075, 130125, true], [7550, 127600, false]]);
    expect(await shop.client.query(api.analytics.conversions, { businessId: shop.businessId, days: 30, throughDay: Math.floor(Date.now() / 86_400_000), workflow: 'orders' })).toMatchObject({ count: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await visitors.close(); }
});

test('confirmed cancellation closes delivery actions while pending cancellation and serializable quote or collection races preserve history', async ({ page, browser, request }) => {
  test.setTimeout(180_000);
  const shop = await prepare(page, request, 'delivery-cancellation.localhost');
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Pickup desk' });
  await shop.client.mutation(api.delivery.saveSettings, { businessId: shop.businessId, enabled: true, pinCodes: ['560001'], feePaise: 5000 });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), paginationOpts = { numItems: 20, cursor: null };
  const ref = { businessId: shop.businessId, productId: shop.product.productId, variantId: shop.product.variants[0].id };
  async function save(shopperName: string, accepted = true) {
    const token = await anonymous.action(api.orderLinks.prepare, {});
    const saved = await anonymous.action(api.orderLinks.submit, { businessId: shop.businessId, hostname: shop.hostname, token,
      items: [{ productId: ref.productId, variantId: ref.variantId, quantity: 1, expectedUnitPricePaise: 120050 }], shopperName, phone: '9876543210', pickupArrangement: '', delivery: { address: '18 Cancellation Road, New Delhi', pinCode: '110001', expectedFeePaise: null } });
    const orderRef = { businessId: shop.businessId, orderId: saved.orderId }, access = { ...orderRef, token };
    if (accepted) await shop.client.mutation(api.orders.accept, orderRef);
    return { orderRef, access };
  }
  const requestCancel = (access: { businessId: string; orderId: string; token: string }) => anonymous.mutation(api.orderAdjustments.requestCancellation, { ...access, reason: 'Shopper asks retailer to review cancellation.' });
  const cancellation = (orderRef: { businessId: Id<'businesses'>; orderId: Id<'orders'> }) => ({ ...orderRef, decision: 'confirm' as const, reason: 'Owner confirms cancellation.', operationId: crypto.randomUUID() });
  const offer = (orderRef: { businessId: Id<'businesses'>; orderId: Id<'orders'> }) => ({ ...orderRef, expectedQuoteId: null, feePaise: 5000, reason: 'Approved exceptional address.', operationId: crypto.randomUUID() });
  const noQuote = await save('Cancelled before delivery quote', false);
  await requestCancel(noQuote.access);
  await shop.client.mutation(api.orderAdjustments.resolveCancellation, cancellation(noQuote.orderRef));
  await expect(shop.client.mutation(api.delivery.offerQuote, offer(noQuote.orderRef)).then(() => true)).rejects.toThrow(/cancelled/);
  expect((await shop.client.query(api.delivery.history, { ...noQuote.orderRef, paginationOpts })).page).toHaveLength(0);

  const pending = await save('Pending cancellation still permits agreement');
  await requestCancel(pending.access);
  const firstCommand = offer(pending.orderRef), first = await shop.client.mutation(api.delivery.offerQuote, firstCommand);
  const replacementCommand = { ...firstCommand, expectedQuoteId: first.quoteId, feePaise: 7500, reason: 'Updated quote while cancellation remains under review.', operationId: crypto.randomUUID() };
  const replacement = await shop.client.mutation(api.delivery.offerQuote, replacementCommand);
  await anonymous.mutation(api.delivery.agree, { ...pending.access, quoteId: replacement.quoteId });
  expect(await anonymous.query(api.orders.privateView, pending.access)).toMatchObject({ cancellationStatus: 'requested', delivery: { status: 'agreed' }, totalPaise: 127550, collectedPaise: 0 });
  await shop.client.mutation(api.orders.recordReceipt, { ...pending.orderRef, amountPaise: 127550, method: 'cash', reference: 'Pending review collection', note: 'Scripted only', operationId: crypto.randomUUID() });
  expect(await anonymous.query(api.orders.privateView, pending.access)).toMatchObject({ cancellationStatus: 'requested', collectedPaise: 127550, paymentStatus: 'paid' });
  const resolved = cancellation(pending.orderRef);
  await shop.client.mutation(api.orderAdjustments.resolveCancellation, resolved);
  await expect(shop.client.mutation(api.delivery.offerQuote, replacementCommand).then(() => true)).rejects.toThrow(/cancelled/);
  await expect(anonymous.mutation(api.delivery.agree, { ...pending.access, quoteId: replacement.quoteId }).then(() => true)).rejects.toThrow(/cancelled/);
  await expect(shop.client.mutation(api.orders.fulfill, pending.orderRef).then(() => true)).rejects.toThrow(/cancelled/);
  await expect(shop.client.mutation(api.orders.recordReceipt, { ...pending.orderRef, amountPaise: 127550, method: 'cash', reference: '', note: '', operationId: crypto.randomUUID() }).then(() => true)).rejects.toThrow(/cancelled/);
  const history = await shop.client.query(api.delivery.history, { ...pending.orderRef, paginationOpts });
  expect(history.page.map(quote => [quote.feePaise, !!quote.agreedAt])).toEqual([[7500, true], [5000, false]]);
  const beforeRetry = await shop.client.query(api.stock.history, { ...ref, paginationOpts });
  await shop.client.mutation(api.orderAdjustments.resolveCancellation, resolved);
  expect(await shop.client.query(api.stock.history, { ...ref, paginationOpts })).toEqual(beforeRetry);

  const quoteRace = await save('Quote races cancellation');
  await requestCancel(quoteRace.access);
  const quoteRaceResults = await Promise.allSettled([shop.client.mutation(api.delivery.offerQuote, offer(quoteRace.orderRef)), shop.client.mutation(api.orderAdjustments.resolveCancellation, cancellation(quoteRace.orderRef))]);
  expect(quoteRaceResults[1].status).toBe('fulfilled');
  const afterQuoteRace = await anonymous.query(api.orders.privateView, quoteRace.access);
  expect(afterQuoteRace).toMatchObject({ cancellationStatus: 'confirmed', collectedPaise: 0, outstandingPaise: 0, source: 'website' });
  await expect(shop.client.mutation(api.delivery.offerQuote, offer(quoteRace.orderRef)).then(() => true)).rejects.toThrow(/cancelled/);

  const agreementRace = await save('Agreement races cancellation');
  const agreementQuote = await shop.client.mutation(api.delivery.offerQuote, offer(agreementRace.orderRef));
  await requestCancel(agreementRace.access);
  const agreementRaceResults = await Promise.allSettled([anonymous.mutation(api.delivery.agree, { ...agreementRace.access, quoteId: agreementQuote.quoteId }), shop.client.mutation(api.orderAdjustments.resolveCancellation, cancellation(agreementRace.orderRef))]);
  expect(agreementRaceResults[1].status).toBe('fulfilled');
  expect(await anonymous.query(api.orders.privateView, agreementRace.access)).toMatchObject({ cancellationStatus: 'confirmed', collectedPaise: 0, outstandingPaise: 0, totalPaise: 125050 });
  await expect(anonymous.mutation(api.delivery.agree, { ...agreementRace.access, quoteId: agreementQuote.quoteId }).then(() => true)).rejects.toThrow(/cancelled/);

  const collectionRace = await save('Collection races cancellation');
  const collectionQuote = await shop.client.mutation(api.delivery.offerQuote, offer(collectionRace.orderRef));
  await anonymous.mutation(api.delivery.agree, { ...collectionRace.access, quoteId: collectionQuote.quoteId });
  await requestCancel(collectionRace.access);
  const original = await anonymous.query(api.orders.privateView, collectionRace.access);
  const receipt = { ...collectionRace.orderRef, amountPaise: 125050, method: 'upi' as const, reference: 'Scripted collection race', note: 'No real transfer', operationId: crypto.randomUUID() };
  const collectionRaceResults = await Promise.allSettled([shop.client.mutation(api.orders.recordReceipt, receipt), shop.client.mutation(api.orderAdjustments.resolveCancellation, cancellation(collectionRace.orderRef))]);
  expect(collectionRaceResults[1].status).toBe('fulfilled');
  const final = await anonymous.query(api.orders.privateView, collectionRace.access);
  expect(final).toMatchObject({ cancellationStatus: 'confirmed', source: 'website', submittedAt: original!.submittedAt, items: original!.items, totalPaise: 125050, outstandingPaise: 0, fulfillmentStatus: 'unfulfilled' });
  expect(final!.collectedPaise).toBe(collectionRaceResults[0].status === 'fulfilled' ? 125050 : 0);
  expect(final!.paymentStatus).toBe(collectionRaceResults[0].status === 'fulfilled' ? 'paid' : 'unpaid');
  await expect(shop.client.mutation(api.orders.recordReceipt, receipt).then(() => true)).rejects.toThrow(/cancelled/);
  expect(await shop.client.query(api.stock.get, ref)).toMatchObject({ allocatedQuantity: 5, committedQuantity: 0, availableQuantity: 5 });
  const visitors = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await visitors.newPage();
    await openPrivate(visitor, `http://${shop.hostname}:3000/order#${new URLSearchParams(agreementRace.access)}`);
    await containsText(visitor.locator('main'), 'Cancellation: confirmed');
    await count(visitor.getByRole('button', { name: 'Agree to delivery quote', exact: true }), 0);
    await page.goto(`/dashboard/${shop.businessId}`);
    const cancelled = page.getByRole('article', { name: 'Order for Cancelled before delivery quote', exact: true });
    await containsText(cancelled, 'Cancellation: confirmed');
    await count(cancelled.getByRole('button', { name: 'Approve delivery and offer quote', exact: true }), 0);
    const audit = page.getByRole('article', { name: 'Order for Pending cancellation still permits agreement', exact: true });
    await containsText(audit, 'Delivery quote history'); await containsText(audit, 'Updated quote while cancellation remains under review.');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await visitors.close(); }
});

test('delivery settings, proposals and agreement enforce business and private-link scope through retries and contention', async ({ page, browser, request }) => {
  test.setTimeout(180_000);
  const a = await prepare(page, request, 'delivery-access-a.localhost');
  const foreign = await browser.newContext(), outsiders = await browser.newContext(), secondOwner = await browser.newContext();
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!), paginationOpts = { numItems: 20, cursor: null };
  try {
    const foreignPage = await foreign.newPage(), outsiderPage = await outsiders.newPage(), secondPage = await secondOwner.newPage();
    const b = await prepare(foreignPage, request, 'delivery-access-b.localhost', 'b');
    await signIn(outsiderPage, 'outsider'); const outsider = await directClient(outsiderPage);
    await signIn(secondPage, 'a'); const second = await directClient(secondPage);
    a.client = await directClient(page);
    for (const shop of [a, b]) {
      await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Counter pickup' });
      await shop.client.mutation(api.delivery.saveSettings, { businessId: shop.businessId, enabled: true, pinCodes: ['560002', '560001', '560001'], feePaise: 5000 });
    }
    const publicSettings = await anonymous.query(api.orders.storefrontSettings, { businessId: a.businessId, hostname: a.hostname });
    expect(publicSettings).toEqual({ pickupInstructions: 'Counter pickup', delivery: { enabled: true, pinCodes: ['560001', '560002'], feePaise: 5000 } });
    expect(await anonymous.query(api.orders.storefrontSettings, { businessId: a.businessId, hostname: b.hostname })).toBeNull();
    const settingsCommand = { businessId: a.businessId, enabled: true, pinCodes: ['560001'], feePaise: 5000 };
    for (const client of [anonymous, b.client, outsider]) {
      await expect(client.query(api.delivery.getSettings, { businessId: a.businessId }).then(() => true)).rejects.toThrow();
      await expect(client.mutation(api.delivery.saveSettings, settingsCommand).then(() => true)).rejects.toThrow();
    }
    for (const invalid of [{ feePaise: -1 }, { feePaise: 0.1 }, { feePaise: 100000001 }, { pinCodes: ['000000'] }, { pinCodes: ['56000x'] }, { pinCodes: Array(101).fill('560001') }]) {
      await expect(a.client.mutation(api.delivery.saveSettings, { ...settingsCommand, ...invalid }).then(() => true)).rejects.toThrow(/PIN codes|whole paise/);
    }
    async function save(shop: typeof a, name: string, delivery = { address: ' 32 Scope Street ', pinCode: '110001', expectedFeePaise: null as number | null }) {
      const token = await anonymous.action(api.orderLinks.prepare, {});
      const args = { businessId: shop.businessId, hostname: shop.hostname, token, items: [{ productId: shop.product.productId, variantId: shop.product.variants[0].id, quantity: 1, expectedUnitPricePaise: 120050 }], shopperName: name, phone: '9876543210', pickupArrangement: '', delivery };
      const saved = await anonymous.action(api.orderLinks.submit, args);
      return { args, access: { businessId: shop.businessId, orderId: saved.orderId, token }, orderRef: { businessId: shop.businessId, orderId: saved.orderId } };
    }
    const one = await save(a, 'Scoped delivery one'), two = await save(a, 'Scoped delivery two'), other = await save(b, 'Foreign delivery shopper');
    const firstView = await anonymous.query(api.orders.privateView, one.access);
    const retry = await anonymous.action(api.orderLinks.submit, { ...one.args, delivery: { expectedFeePaise: null, pinCode: '110001', address: '32 Scope Street' } });
    expect(retry.orderId).toBe(one.orderRef.orderId);
    await a.client.mutation(api.delivery.saveSettings, { ...settingsCommand, feePaise: 6000 });
    expect((await anonymous.action(api.orderLinks.submit, one.args)).orderId).toBe(one.orderRef.orderId);
    expect(await anonymous.query(api.orders.privateView, one.access)).toEqual(firstView);
    const countBefore = (await a.client.query(api.orders.ownerList, { businessId: a.businessId, paginationOpts })).page.length;
    for (const delivery of [{ address: 'Valid address', pinCode: '560001', expectedFeePaise: 5000 }, { address: 'Valid address', pinCode: '110001', expectedFeePaise: 5000 }, { address: '', pinCode: '110001', expectedFeePaise: null }, { address: 'x'.repeat(1001), pinCode: '110001', expectedFeePaise: null }, { address: 'Valid address', pinCode: '000000', expectedFeePaise: null }]) {
      await expect(anonymous.action(api.orderLinks.submit, { ...one.args, token: await anonymous.action(api.orderLinks.prepare, {}), delivery }).then(() => true)).rejects.toThrow(/coverage or fee changed|delivery address/);
    }
    expect((await a.client.query(api.orders.ownerList, { businessId: a.businessId, paginationOpts })).page).toHaveLength(countBefore);
    const command = { ...one.orderRef, expectedQuoteId: null, feePaise: 5000, reason: 'Approved scope address', operationId: crypto.randomUUID() };
    for (const client of [anonymous, b.client, outsider]) {
      await expect(client.mutation(api.delivery.offerQuote, command).then(() => true)).rejects.toThrow();
      await expect(client.query(api.delivery.history, { ...one.orderRef, paginationOpts }).then(() => true)).rejects.toThrow();
    }
    await expect(a.client.mutation(api.delivery.offerQuote, { ...command, orderId: other.orderRef.orderId }).then(() => true)).rejects.toThrow(/unavailable/);
    await expect(b.client.mutation(api.delivery.offerQuote, { ...command, businessId: b.businessId }).then(() => true)).rejects.toThrow(/unavailable/);
    await expect(a.client.query(api.delivery.history, { businessId: a.businessId, orderId: other.orderRef.orderId, paginationOpts }).then(() => true)).rejects.toThrow(/unavailable/);
    for (const invalid of [{ feePaise: -1 }, { feePaise: 0.1 }, { feePaise: 100000001 }, { reason: ' ' }, { reason: 'x'.repeat(501) }, { operationId: 'bad' }]) {
      await expect(a.client.mutation(api.delivery.offerQuote, { ...command, ...invalid }).then(() => true)).rejects.toThrow(/whole paise/);
    }
    const duplicates = await Promise.all([a.client.mutation(api.delivery.offerQuote, command), second.mutation(api.delivery.offerQuote, { ...command, reason: ' Approved scope address ' })]);
    expect(duplicates[0]).toEqual(duplicates[1]);
    expect((await a.client.query(api.delivery.history, { ...one.orderRef, paginationOpts })).page).toHaveLength(1);
    for (const change of [{ feePaise: 5001 }, { reason: 'Different explanation' }, { orderId: two.orderRef.orderId }]) {
      await expect(a.client.mutation(api.delivery.offerQuote, { ...command, ...change }).then(() => true)).rejects.toThrow(/different delivery quote/);
    }
    const competing = [5000, 6000].map(feePaise => ({ ...command, ...two.orderRef, feePaise, operationId: crypto.randomUUID() }));
    const proposals = await Promise.allSettled([a.client.mutation(api.delivery.offerQuote, competing[0]), second.mutation(api.delivery.offerQuote, competing[1])]);
    expect(proposals.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(proposals.filter(result => result.status === 'rejected')).toHaveLength(1);
    const secondQuote = (await anonymous.query(api.orders.privateView, two.access))!.delivery!.quoteId!;
    for (const access of [{ ...one.access, token: other.access.token }, { ...one.access, businessId: b.businessId }, { ...two.access, token: one.access.token }, { ...other.access, token: one.access.token }, { ...one.access, token: '' }, { ...one.access, orderId: 'invalid' }]) {
      expect(await anonymous.query(api.orders.privateView, access)).toBeNull();
      await expect(anonymous.mutation(api.delivery.agree, { ...access, quoteId: duplicates[0].quoteId }).then(() => true)).rejects.toThrow(/link unavailable/);
    }
    await expect(anonymous.mutation(api.delivery.agree, { ...one.access, quoteId: secondQuote }).then(() => true)).rejects.toThrow(/current quote|quote changed/);
    const race = await Promise.allSettled([anonymous.mutation(api.delivery.agree, { ...one.access, quoteId: duplicates[0].quoteId }), second.mutation(api.delivery.offerQuote, { ...command, expectedQuoteId: duplicates[0].quoteId, feePaise: 7500, operationId: crypto.randomUUID() })]);
    expect(race.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    let current = (await anonymous.query(api.orders.privateView, one.access))!;
    if (current.delivery!.status === 'quoted') await anonymous.mutation(api.delivery.agree, { ...one.access, quoteId: current.delivery!.quoteId! });
    current = (await anonymous.query(api.orders.privateView, one.access))!;
    expect(current.acceptanceStatus).toBe('requested'); expect(current.delivery!.status).toBe('agreed');
    const privateJson = JSON.stringify(current);
    for (const hidden of [one.access.token, command.operationId, 'tokenHash', 'submissionHash', 'quotedBy', 'coveragePinCodes']) expect(privateJson.includes(hidden)).toBe(false);
    const stock = await a.client.query(api.stock.get, { businessId: a.businessId, productId: a.product.productId, variantId: a.product.variants[0].id });
    expect(stock).toMatchObject({ allocatedQuantity: 5, committedQuantity: 0, availableQuantity: 5, revision: 1 });
    await a.client.mutation(api.orders.revokeLink, two.orderRef);
    await expect(anonymous.mutation(api.delivery.agree, { ...two.access, quoteId: secondQuote }).then(() => true)).rejects.toThrow(/link unavailable/);
    const replacement = await a.client.action(api.orderLinks.reissue, two.orderRef);
    expect(await anonymous.query(api.orders.privateView, two.access)).toBeNull();
    await anonymous.mutation(api.delivery.agree, { ...two.orderRef, token: replacement.token, quoteId: secondQuote });
    await a.client.mutation(api.delivery.saveSettings, { ...settingsCommand, enabled: false });
    await expect(anonymous.action(api.orderLinks.submit, { ...one.args, token: await anonymous.action(api.orderLinks.prepare, {}) }).then(() => true)).rejects.toThrow(/not currently offered/);
    const pickup = await anonymous.action(api.orderLinks.submit, { ...one.args, token: await anonymous.action(api.orderLinks.prepare, {}), delivery: undefined, pickupArrangement: 'Pickup instead' });
    expect(pickup.orderId === one.orderRef.orderId).toBe(false);
    a.client = await directClient(page);
    await ownerAccess(a.owner, false);
    await expect(a.client.query(api.delivery.getSettings, { businessId: a.businessId }).then(() => true)).rejects.toThrow(/unavailable/);
    await expect(a.client.mutation(api.delivery.saveSettings, settingsCommand).then(() => true)).rejects.toThrow(/unavailable/);
    await expect(a.client.mutation(api.delivery.offerQuote, command).then(() => true)).rejects.toThrow(/unavailable/);
    await expect(a.client.query(api.delivery.history, { ...one.orderRef, paginationOpts }).then(() => true)).rejects.toThrow(/unavailable/);
  } finally { await foreign.close(); await outsiders.close(); await secondOwner.close(); }
});
