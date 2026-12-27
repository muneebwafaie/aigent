import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';
import { setAppointmentClock } from './appointment-clock';

const fixtures: Awaited<ReturnType<typeof provisionCapabilityBusiness>>[] = [];
test.afterEach(async () => { await setAppointmentClock('2030-01-07T03:30:00Z'); for (const owner of fixtures.splice(0)) await ownerAccess(owner, false); });
const report = api.recordedFinances.report;
async function prepare(page: Page, hostname: string, role: 'a' | 'b' = 'a') {
  const owner = await provisionCapabilityBusiness(await signIn(page, role)); fixtures.push(owner);
  const businessId = owner.businessId as Id<'businesses'>, client = await directClient(page);
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: false, appointments: true, forms: false } });
  const preview = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: preview.revision });
  await client.mutation(api.sites.saveHostname, { businessId, hostname });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Recorded finances salon', description: '', contact: '' });
  await client.mutation(api.sites.publish, { businessId });
  await client.mutation(api.appointments.saveSettings, { businessId, timeZone: 'Asia/Kolkata', capacity: 1, durationMinutes: 30, afterBufferMinutes: 0,
    startSpacingMinutes: 30, minimumNoticeMinutes: 0, horizonDays: 14, hours: Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 1020 })) });
  const serviceId = await client.mutation(api.appointments.saveService, { businessId, details: { name: 'Saved price service', description: '', pricePaise: 45001, durationMinutes: null, afterBufferMinutes: null } });
  await client.mutation(api.appointments.publishService, { businessId, serviceId, publish: true });
  return { owner, businessId, client, serviceId, hostname };
}
const currentDate = () => new Date().toISOString().slice(0, 10);
const args = (businessId: Id<'businesses'>) => ({ businessId, fromDate: currentDate(), throughDate: '2030-01-08', source: 'all' as const, method: 'all' as const });

test('owner reconciles source and external method filters without assigning unpaid bookings a payment method', async ({ page }) => {
  test.setTimeout(120_000);
  const shop = await prepare(page, 'finances-sources.localhost');
  const book = (source: 'phone' | 'walk-in', time: string) => shop.client.mutation(api.appointmentManual.book, { businessId: shop.businessId, serviceId: shop.serviceId, source, localStartsAt: `2030-01-07T${time}` });
  const phone = await book('phone', '10:00'), walkIn = await book('walk-in', '11:00'), unpaid = await book('phone', '12:00'), cancelled = await book('walk-in', '13:00');
  await shop.client.mutation(api.appointmentChanges.ownerCancel, { businessId: shop.businessId, appointmentId: cancelled, expectedVersion: 0 });
  const receipt = { businessId: shop.businessId, appointmentId: phone, requestKey: 'phone-upi-receipt', amountPaise: 45001, method: 'upi' as const, note: 'Private payment note must not enter report' };
  const ids = await Promise.all([shop.client.mutation(api.appointmentPayments.recordReceipt, receipt), shop.client.mutation(api.appointmentPayments.recordReceipt, receipt)]);
  expect(ids[0]).toBe(ids[1]);
  await shop.client.mutation(api.appointmentPayments.recordReceipt, { ...receipt, appointmentId: walkIn, requestKey: 'walk-in-upi-receipt', method: 'upi' });
  await page.goto(`/dashboard/${shop.businessId}`);
  await page.getByRole('link', { name: 'Recorded finances', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Recorded finances', exact: true })).toBeVisible();
  await page.getByLabel('From date (UTC)', { exact: true }).fill(currentDate());
  await page.getByLabel('Through date (UTC)', { exact: true }).fill('2030-01-08');
  await expect(page.getByLabel('Recorded value', { exact: true })).toHaveText('₹1,800.04');
  await expect(page.getByLabel('Gross collected', { exact: true })).toHaveText('₹900.02');
  await expect(page.getByLabel('Outstanding', { exact: true })).toHaveText('₹450.01');
  await expect(page.getByText('Unrecorded in-store merchandise sales: unavailable.', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Order value', exact: true })).toHaveCount(0);
  await page.getByLabel('Transaction source', { exact: true }).selectOption('phone');
  await expect(page.getByLabel('Recorded value', { exact: true })).toHaveText('₹900.02');
  await expect(page.getByLabel('Gross collected', { exact: true })).toHaveText('₹450.01');
  await page.getByLabel('Payment method', { exact: true }).selectOption('upi');
  await expect(page.getByLabel('Recorded value', { exact: true })).toHaveText('Not attributed by method');
  await expect(page.getByLabel('Outstanding', { exact: true })).toHaveText('Not attributed by method');
  await expect(page.getByLabel('Gross collected', { exact: true })).toHaveText('₹450.01');
  await page.getByLabel('Transaction source', { exact: true }).selectOption('walk-in');
  await expect(page.getByLabel('Gross collected', { exact: true })).toHaveText('₹450.01');
  await expect(page.getByText('Selected source covers recorded appointments only. In-store merchandise sales are unavailable.', { exact: true })).toBeVisible();
  await page.getByLabel('Payment method', { exact: true }).selectOption('cash');
  await expect(page.getByLabel('Gross collected', { exact: true })).toHaveText('₹0.00');
  const result = await shop.client.query(report, args(shop.businessId));
  expect(result).toMatchObject({ complete: true, ordersVisible: false, appointmentsVisible: true, totals: { valuePaise: 180004, collectedPaise: 90002, outstandingPaise: 45001, refundedPaise: 0, netPaise: 90002 } });
  expect(JSON.stringify(result)).not.toMatch(/Private payment|token|phone-upi|visitorName|9876543210/);
  expect((await shop.client.query(api.appointmentPayments.ownerView, { businessId: shop.businessId, appointmentId: unpaid })).outstandingPaise).toBe(45001);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Recorded finances', exact: true })).toBeVisible();
});

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
async function merchandise(page: Page, request: APIRequestContext, shop: Awaited<ReturnType<typeof prepare>>, variants = 1) {
  await shop.client.mutation(api.capabilities.save, { businessId: shop.businessId, capabilities: { commerce: true, appointments: true, forms: false } });
  const review = await shop.client.mutation(api.capabilities.preview, { businessId: shop.businessId });
  await shop.client.mutation(api.capabilities.approve, { businessId: shop.businessId, revision: review.revision });
  await shop.client.mutation(api.sites.publish, { businessId: shop.businessId });
  await shop.client.mutation(api.orders.saveSettings, { businessId: shop.businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Collect at counter' });
  const site = await shop.client.query(api.sites.getDraft, { businessId: shop.businessId });
  const token = await page.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
  const upload = await request.post(`${site.mediaBase}/media/upload?businessId=${shop.businessId}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, data: png });
  expect(upload.status()).toBe(201);
  const product = await shop.client.mutation(api.products.save, { businessId: shop.businessId, name: 'Saved price linen', description: variants > 1 ? 'x'.repeat(4000) : 'Pickup merchandise', pricePaise: 120050, photoIds: [(await upload.json()).mediaId], variants: Array.from({ length: variants }, (_, i) => ({ size: `Size ${i}`, color: 'Blue' })) });
  await shop.client.mutation(api.products.review, { businessId: shop.businessId, productId: product.productId });
  await shop.client.mutation(api.products.publish, { businessId: shop.businessId, productId: product.productId, revision: product.revision });
  for (const variant of product.variants) await shop.client.mutation(api.stock.adjust, { businessId: shop.businessId, productId: product.productId, variantId: variant.id, reason: 'opening', quantity: 10, expectedRevision: 0, note: '', operationId: crypto.randomUUID() });
  const visitor = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  return async (index: number) => {
    const secret = await visitor.action(api.orderLinks.prepare, {});
    const result = await visitor.action(api.orderLinks.submit, { businessId: shop.businessId, hostname: shop.hostname, token: secret, items: product.variants.map(v => ({ productId: product.productId, variantId: v.id, quantity: 1, expectedUnitPricePaise: 120050 })), shopperName: `Report shopper ${index}`, phone: '9876543210', pickupArrangement: 'Counter' });
    return { orderId: result.orderId, secret, visitor };
  };
}

test('mixed website cash pickup and service ledgers reconcile gross, refunds and current cohort outstanding through retries and cancellation', async ({ page, request }) => {
  test.setTimeout(150_000);
  const shop = await prepare(page, 'finances-ledgers.localhost');
  const submit = await merchandise(page, request, shop);
  const paid = await submit(1), outstanding = await submit(2), rejected = await submit(3), cancelled = await submit(4);
  const ref = (orderId: Id<'orders'>) => ({ businessId: shop.businessId, orderId });
  await shop.client.mutation(api.orders.accept, ref(paid.orderId));
  await shop.client.mutation(api.orders.accept, ref(outstanding.orderId));
  await shop.client.mutation(api.orders.fulfill, ref(outstanding.orderId));
  await shop.client.mutation(api.orders.reject, { ...ref(rejected.orderId), reason: 'Unavailable requested merchandise' });
  await shop.client.mutation(api.orders.accept, ref(cancelled.orderId));
  await cancelled.visitor.mutation(api.orderAdjustments.requestCancellation, { ...ref(cancelled.orderId), token: cancelled.secret, reason: 'Cancel pickup' }).then(() => undefined);
  await shop.client.mutation(api.orderAdjustments.resolveCancellation, { ...ref(cancelled.orderId), decision: 'confirm', reason: 'Cancelled unpaid pickup', operationId: 'cancel-unpaid-report' });
  const receiptArgs = { ...ref(paid.orderId), amountPaise: 120050, method: 'cash' as const, reference: '', note: 'Private order cash note', operationId: 'report-order-cash-receipt' };
  const receipts = await Promise.all([shop.client.mutation(api.orders.recordReceipt, receiptArgs), shop.client.mutation(api.orders.recordReceipt, receiptArgs)]);
  expect(receipts[0]).toEqual(receipts[1]);
  await shop.client.mutation(api.orders.fulfill, ref(paid.orderId));
  await shop.client.mutation(api.orderAdjustments.approveReturn, { ...ref(paid.orderId), reason: 'Full merchandise return', operationId: 'report-return-approval' });
  await shop.client.mutation(api.orderAdjustments.approveRefund, { ...ref(paid.orderId), receiptId: receipts[0].receiptId, amountPaise: 120050, reason: 'Return full original payment', operationId: 'report-refund-approval' });
  const website = await paid.visitor.action(api.appointmentLinks.book, { businessId: shop.businessId, hostname: shop.hostname, serviceId: shop.serviceId, startsAt: Date.parse('2030-01-07T10:00:00+05:30'), visitorName: 'Website visitor', phone: '9876543211' });
  const phone = await shop.client.mutation(api.appointmentManual.book, { businessId: shop.businessId, serviceId: shop.serviceId, source: 'phone', localStartsAt: '2030-01-07T11:00' });
  await shop.client.mutation(api.appointmentManual.book, { businessId: shop.businessId, serviceId: shop.serviceId, source: 'walk-in', localStartsAt: '2030-01-07T12:00' });
  await shop.client.mutation(api.appointmentPayments.recordReceipt, { businessId: shop.businessId, appointmentId: website.appointmentId, amountPaise: 45001, method: 'other', note: '', requestKey: 'report-website-other' });
  const phoneReceipt = await shop.client.mutation(api.appointmentPayments.recordReceipt, { businessId: shop.businessId, appointmentId: phone, amountPaise: 45001, method: 'upi', note: '', requestKey: 'report-phone-upi' });
  await shop.client.mutation(api.appointmentChanges.ownerCancel, { businessId: shop.businessId, appointmentId: phone, expectedVersion: 0 });
  const before = await shop.client.query(report, args(shop.businessId));
  expect(before.totals).toEqual({ valuePaise: 615203, outstandingPaise: 165051, collectedPaise: 210052, refundedPaise: 0, netPaise: 210052 });
  const orderRefund = { ...ref(paid.orderId), amountPaise: 120050, method: 'upi' as const, reference: '', note: 'Private refund note', operationId: 'report-order-refund' };
  await Promise.all([shop.client.mutation(api.orderAdjustments.recordRefund, orderRefund), shop.client.mutation(api.orderAdjustments.recordRefund, orderRefund)]);
  await setAppointmentClock('2030-01-08T00:00:00Z');
  const phoneRefund = { businessId: shop.businessId, appointmentId: phone, receiptId: phoneReceipt, amountPaise: 45001, method: 'cash' as const, note: '', requestKey: 'report-phone-refund', ownerApproved: true };
  await Promise.all([shop.client.mutation(api.appointmentPayments.recordRefund, phoneRefund), shop.client.mutation(api.appointmentPayments.recordRefund, phoneRefund)]);
  expect((await shop.client.query(report, args(shop.businessId))).totals).toEqual({ valuePaise: 615203, outstandingPaise: 165051, collectedPaise: 210052, refundedPaise: 165051, netPaise: 45001 });
  // Independent owner ledger projections and recorded snapshots reconcile to literal totals.
  const saved = await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { cursor: null, numItems: 20 } });
  expect(saved.page.reduce((n, o) => n + o.collectedPaise, 0)).toBe(120050);
  expect(saved.page.reduce((n, o) => n + o.refundedPaise, 0)).toBe(120050);
  expect(saved.page.reduce((n, o) => n + o.outstandingPaise, 0)).toBe(120050);
  const ledger = await shop.client.query(api.appointmentPayments.ownerLedger, { businessId: shop.businessId, paginationOpts: { cursor: null, numItems: 20 } });
  expect(ledger.isDone).toBe(true);
  expect(ledger.page.map(e => [e.kind, e.source, e.method, e.amountPaise]).sort()).toEqual([['receipt', 'website', 'other', 45001], ['receipt', 'phone', 'upi', 45001], ['refund', 'phone', 'cash', 45001]].sort());
  const cash = await shop.client.query(report, { ...args(shop.businessId), method: 'cash' });
  expect(cash.totals).toEqual({ valuePaise: null, outstandingPaise: null, collectedPaise: 120050, refundedPaise: 45001, netPaise: 75049 });
  expect((await shop.client.query(report, { ...args(shop.businessId), source: 'website', method: 'cash' })).totals?.collectedPaise).toBe(120050);
  expect((await shop.client.query(report, { ...args(shop.businessId), source: 'phone', method: 'upi' })).totals?.collectedPaise).toBe(45001);
  for (const [source, method, collectedPaise, refundedPaise] of [
    ['website', 'cash', 120050, 0], ['website', 'upi', 0, 120050], ['website', 'other', 45001, 0],
    ['phone', 'cash', 0, 45001], ['phone', 'upi', 45001, 0], ['phone', 'other', 0, 0],
    ['walk-in', 'cash', 0, 0], ['walk-in', 'upi', 0, 0], ['walk-in', 'other', 0, 0],
  ] as const) {
    expect((await shop.client.query(report, { ...args(shop.businessId), source, method })).totals).toMatchObject({ valuePaise: null, outstandingPaise: null, collectedPaise, refundedPaise });
  }
  const refundDay = await shop.client.query(report, { ...args(shop.businessId), fromDate: '2030-01-08', throughDate: '2030-01-08' });
  expect(refundDay.totals).toEqual({ valuePaise: 0, outstandingPaise: 0, collectedPaise: 0, refundedPaise: 45001, netPaise: -45001 });
  expect((await shop.client.query(report, { ...args(shop.businessId), fromDate: '2030-01-07', throughDate: '2030-01-07' })).totals).toEqual({ valuePaise: 0, outstandingPaise: 0, collectedPaise: 90002, refundedPaise: 0, netPaise: 90002 });
  await page.goto(`/dashboard/${shop.businessId}/finances`);
  await page.getByLabel('From date (UTC)', { exact: true }).fill('2030-01-08');
  await page.getByLabel('Through date (UTC)', { exact: true }).fill('2030-01-08');
  await expect(page.getByLabel('Refunds', { exact: true })).toHaveText('₹450.01');
  await expect(page.getByLabel('Net money movement', { exact: true })).toHaveText('-₹450.01');
  // Historical relevance survives withdrawing both capabilities, even in an empty period.
  await shop.client.mutation(api.capabilities.save, { businessId: shop.businessId, capabilities: { commerce: false, appointments: false, forms: false } });
  const withdrawn = await shop.client.mutation(api.capabilities.preview, { businessId: shop.businessId });
  await shop.client.mutation(api.capabilities.approve, { businessId: shop.businessId, revision: withdrawn.revision });
  await shop.client.mutation(api.sites.publish, { businessId: shop.businessId });
  expect(await shop.client.query(report, { ...args(shop.businessId), fromDate: '2020-01-01', throughDate: '2020-01-01' })).toMatchObject({ ordersVisible: true, appointmentsVisible: true, totals: { valuePaise: 0, collectedPaise: 0 } });
  await expect(page.getByRole('heading', { name: 'Order value', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Private order cash note', { exact: true })).toHaveCount(0);
});

test('recorded finances independently denies anonymous, foreign, outsider and revoked owners and keeps businesses separate', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const a = await prepare(page, 'finances-access-a.localhost');
  const second = await browser.newContext(), outsiders = await browser.newContext(), anonymousContext = await browser.newContext();
  try {
    const bPage = await second.newPage(), outsiderPage = await outsiders.newPage();
    const b = await prepare(bPage, 'finances-access-b.localhost', 'b');
    await signIn(outsiderPage, 'outsider');
    const outsider = await directClient(outsiderPage), anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const emptyOwner = await provisionCapabilityBusiness(a.owner); fixtures.push(emptyOwner);
    expect(await a.client.query(report, args(emptyOwner.businessId as Id<'businesses'>))).toMatchObject({ complete: true, ordersVisible: false, appointmentsVisible: false });
    for (const client of [b.client, outsider, anonymous]) await expect(client.query(report, args(a.businessId))).rejects.toThrow(/Sign in again|unavailable to your account/);
    await expect(a.client.query(report, args(b.businessId))).rejects.toThrow(/unavailable to your account/);
    const booking = await a.client.mutation(api.appointmentManual.book, { businessId: a.businessId, serviceId: a.serviceId, source: 'walk-in', localStartsAt: '2030-01-07T10:00' });
    await a.client.mutation(api.appointmentPayments.recordReceipt, { businessId: a.businessId, appointmentId: booking, amountPaise: 45001, method: 'upi', note: 'A-only private ledger', requestKey: 'access-receipt-key' });
    expect((await a.client.query(report, args(a.businessId))).totals?.collectedPaise).toBe(45001);
    expect((await b.client.query(report, args(b.businessId))).totals).toEqual({ valuePaise: 0, outstandingPaise: 0, collectedPaise: 0, refundedPaise: 0, netPaise: 0 });
    for (const dates of [{ fromDate: '2030-02-30', throughDate: '2030-03-01' }, { fromDate: '2030-01-08', throughDate: '2030-01-07' }, { fromDate: 'bad', throughDate: '2030-01-07' }]) await expect(a.client.query(report, { ...args(a.businessId), ...dates })).rejects.toThrow(/valid UTC dates|through date/);
    await page.goto(`/dashboard/${a.businessId}/finances`);
    await page.getByLabel('Through date (UTC)', { exact: true }).fill('2030-01-08');
    await expect(page.getByLabel('Gross collected', { exact: true })).toHaveText('₹450.01');
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${a.businessId}/finances`)}&redirect_url=https%3A%2F%2Fexample.org%2Foutside`);
    await expect(page).toHaveURL(`/dashboard/${a.businessId}/finances`);
    await expect(page.getByRole('heading', { name: 'Recorded finances', exact: true })).toBeVisible();
    const anonymousPage = await anonymousContext.newPage();
    await anonymousPage.goto(`http://localhost:3000/dashboard/${a.businessId}/finances`);
    await expect(anonymousPage).toHaveURL(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${a.businessId}/finances`)}`);
    await ownerAccess(a.owner, false);
    await expect(a.client.query(report, args(a.businessId))).rejects.toThrow(/unavailable to your account/);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
    await expect(page.getByLabel('Gross collected', { exact: true })).toHaveCount(0);
  } finally { await second.close(); await outsiders.close(); await anonymousContext.close(); }
});

test('oversized real saved orders make combined figures unavailable instead of silently reporting a prefix', async ({ page, request }) => {
  test.setTimeout(180_000);
  const shop = await prepare(page, 'finances-budget.localhost');
  const submit = await merchandise(page, request, shop, 50);
  for (let i = 0; i < 11; i++) await submit(i).then(() => undefined);
  let cursor: string | null = null, count = 0;
  do {
    const saved: { page: unknown[]; isDone: boolean; continueCursor: string } = await shop.client.query(api.orders.ownerList, { businessId: shop.businessId, paginationOpts: { cursor, numItems: 20 } });
    count += saved.page.length; cursor = saved.isDone ? null : saved.continueCursor;
  } while (cursor);
  expect(count).toBe(11);
  const result = await shop.client.query(report, args(shop.businessId));
  expect(result).toMatchObject({ complete: false, totals: null, orders: null, appointments: null });
  await page.goto(`/dashboard/${shop.businessId}/finances`);
  await expect(page.getByLabel('Recorded value', { exact: true })).toHaveText('Unavailable');
  await expect(page.getByLabel('Gross collected', { exact: true })).toHaveText('Unavailable');
  await expect(page.getByRole('status').filter({ hasText: 'No partial totals are shown.' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Gross collected', { exact: true })).toHaveText('Unavailable');
  // Narrowing the creation period excludes large records; empty recorded money stays exact.
  const empty = await shop.client.query(report, { ...args(shop.businessId), fromDate: '2020-01-01', throughDate: '2020-01-01' });
  expect(empty).toMatchObject({ complete: true, totals: { valuePaise: 0, collectedPaise: 0 } });
  await page.getByLabel('Payment method', { exact: true }).selectOption('cash');
  await expect(page.getByLabel('Recorded value', { exact: true })).toHaveText('Not attributed by method');
  await expect(page.getByLabel('Gross collected', { exact: true })).toHaveText('₹0.00');
});
