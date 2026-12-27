import { test, expect, type Page } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import type { FunctionReturnType } from 'convex/server';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { setAppointmentClock } from './appointment-clock';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';

const fixtures: Awaited<ReturnType<typeof provisionCapabilityBusiness>>[] = [];
let clockChanged = false;
test.afterEach(async () => { if (clockChanged) { await setAppointmentClock('2030-01-07T03:30:00Z'); clockChanged = false; } for (const owner of fixtures.splice(0)) await ownerAccess(owner, false); });
const all = { commerce: true, appointments: true, forms: true };
async function prepare(page: Page, hostname: string, role: 'a' | 'b' = 'a') {
  const identity = await provisionCapabilityBusiness(await signIn(page, role)); fixtures.push(identity);
  const businessId = identity.businessId as Id<'businesses'>, client = await directClient(page);
  await client.mutation(api.capabilities.save, { businessId, capabilities: all });
  const preview = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: preview.revision });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Attention business', description: '', contact: 'PRIVATE contact' });
  await client.mutation(api.sites.saveHostname, { businessId, hostname });
  const formId = await client.mutation(api.forms.save, { businessId, definition: { title: 'Alteration inquiry', description: '', fields: [{ id: 'message', label: 'Message', type: 'text', required: true, choices: [] }] } });
  await client.mutation(api.sites.publish, { businessId });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  async function inquire(message: string) { await anonymous.mutation(api.forms.submit, { businessId, hostname, formId, revision: 1, answers: [{ fieldId: 'message', value: message }] }); }
  return { identity, businessId, client, anonymous, formId, hostname, inquire };
}

test('phone owner reviews an exact older inquiry and attention clears while filtered activity remains', async ({ page }) => {
  test.setTimeout(120000);
  const owner = await prepare(page, 'attention-inquiry.localhost');
  await owner.inquire('Earliest PRIVATE answer');
  const first = (await owner.client.query(api.forms.listSubmissions, { businessId: owner.businessId, formId: owner.formId, paginationOpts: { numItems: 20, cursor: null } })).page[0];
  for (let i = 0; i < 21; i++) await owner.inquire(`Later inquiry ${i}`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/dashboard/${owner.businessId}`);
  await page.getByRole('link', { name: 'Attention and activity', exact: true }).click();
  await expect(page).toHaveURL(`/dashboard/${owner.businessId}/activity`);
  await expect(page.getByRole('heading', { name: 'Attention and activity', exact: true })).toBeVisible();
  const attention = page.getByRole('region', { name: 'Needs attention', exact: true });
  await attention.getByRole('button', { name: 'Show more attention items', exact: true }).click();
  const item = attention.getByRole('article', { name: `Attention inquiry-${first.submissionId}`, exact: true });
  await expect(item).toContainText('Review inquiry');
  await item.getByRole('link', { name: 'Open record', exact: true }).click();
  await expect(page.getByText('Earliest PRIVATE answer', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Mark reviewed', exact: true }).click();
  await expect(page.getByText('Inquiry reviewed.', { exact: true })).toBeVisible();
  await page.goto(`/dashboard/${owner.businessId}/activity`);
  await expect(page.getByRole('region', { name: 'Needs attention', exact: true })).toBeVisible();
  await expect(item).toHaveCount(0);
  const activity = page.getByRole('region', { name: 'Business activity', exact: true });
  await activity.getByLabel('Activity type', { exact: true }).selectOption('inquiry');
  await expect(activity.getByText('Inquiry reviewed', { exact: true })).toBeVisible();
  await activity.getByRole('button', { name: 'Show more activity', exact: true }).click();
  await expect(activity.getByRole('article', { name: `Activity inquiry-${first.submissionId}-received`, exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
async function merchandise(page: Page, owner: Awaited<ReturnType<typeof prepare>>) {
  const { client, businessId } = owner;
  const site = await client.query(api.sites.getDraft, { businessId });
  const token = await page.evaluate(() => window.Clerk.session?.getToken({ template: 'convex' }));
  const upload = await page.request.post(`${site.mediaBase}/media/upload?businessId=${businessId}`, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/png' }, data: png });
  expect(upload.status()).toBe(201);
  const product = await client.mutation(api.products.save, { businessId, name: 'Attention linen', description: 'Saved commercial details', pricePaise: 120050, photoIds: [(await upload.json()).mediaId], variants: [{ size: 'M', color: 'Blue' }] });
  await client.mutation(api.products.review, { businessId, productId: product.productId });
  await client.mutation(api.products.publish, { businessId, productId: product.productId, revision: product.revision });
  const reference = { businessId, productId: product.productId, variantId: product.variants[0].id };
  await client.mutation(api.stock.adjust, { ...reference, reason: 'opening', quantity: 5, note: 'PRIVATE stock note', operationId: crypto.randomUUID(), expectedRevision: 0 });
  await client.mutation(api.orders.saveSettings, { businessId, whatsappPhone: '+919876543210', pickupInstructions: 'Collect at counter' });
  async function request(name: string, delivery = false) {
    const secret = await owner.anonymous.action(api.orderLinks.prepare, {});
    const { orderId } = await owner.anonymous.action(api.orderLinks.submit, { businessId, hostname: owner.hostname, token: secret, items: [{ productId: reference.productId, variantId: reference.variantId, quantity: 1, expectedUnitPricePaise: 120050 }], shopperName: name, phone: '9876543210', pickupArrangement: delivery ? '' : 'Counter', ...(delivery ? { delivery: { address: 'PRIVATE address', pinCode: '560099', expectedFeePaise: null } } : {}) });
    return { orderId, secret };
  }
  return { product, reference, request };
}

test('an old pending order opens its exact owner actions and resolved work stays in chronological activity', async ({ page }) => {
  test.setTimeout(120000);
  const owner = await prepare(page, 'attention-orders.localhost');
  const stock = await merchandise(page, owner);
  const first = await stock.request('Earliest owner action');
  for (let i = 0; i < 51; i++) {
    const later = await stock.request(`Later ${i}`);
    await owner.client.mutation(api.orders.reject, { businessId: owner.businessId, orderId: later.orderId, reason: 'No longer needed' });
  }
  expect((await owner.client.query(api.businessActivity.snapshot, { businessId: owner.businessId, currentMinute: now })).attention.some(item => item.id === `order-${first.orderId}`)).toBe(true);
  await page.goto(`/dashboard/${owner.businessId}/activity`);
  const attention = page.getByRole('region', { name: 'Needs attention', exact: true });
  const item = attention.getByRole('article', { name: `Attention order-${first.orderId}`, exact: true });
  await expect(item).toContainText('Decide pending request');
  await item.getByRole('link', { name: 'Open record', exact: true }).click();
  await expect(page).toHaveURL(`/dashboard/${owner.businessId}/orders/${first.orderId}`);
  const order = page.getByRole('article', { name: 'Order for Earliest owner action', exact: true });
  await order.getByLabel('Reason shown to shopper', { exact: true }).fill('Owner declines this request');
  await order.getByRole('button', { name: 'Reject request', exact: true }).click();
  await expect(order).toContainText('Acceptance: rejected');
  await page.goto(`/dashboard/${owner.businessId}/activity`);
  await expect(page.getByRole('region', { name: 'Needs attention', exact: true })).toBeVisible();
  await expect(item).toHaveCount(0);
  const activity = page.getByRole('region', { name: 'Business activity', exact: true });
  await expect(activity.getByRole('article', { name: `Activity order-${first.orderId}-rejected`, exact: true })).toBeVisible();
  await page.goto(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${owner.businessId}/orders/${first.orderId}`)}`);
  await expect(page).toHaveURL(`/dashboard/${owner.businessId}/orders/${first.orderId}`);
});

test('delivery agreement, cancellation, return and refund remain separate attention work after capability withdrawal', async ({ page }) => {
  test.setTimeout(120000);
  const owner = await prepare(page, 'attention-adjustments.localhost');
  const stock = await merchandise(page, owner), businessId = owner.businessId;
  await owner.client.mutation(api.delivery.saveSettings, { businessId, enabled: true, pinCodes: ['560001'], feePaise: 5000 });
  const delivery = await stock.request('Outside coverage', true), ref = { businessId, orderId: delivery.orderId };
  await owner.client.mutation(api.orders.accept, ref);
  await page.goto(`/dashboard/${businessId}/activity`);
  const item = page.getByRole('region', { name: 'Needs attention', exact: true }).getByRole('article', { name: `Attention order-${delivery.orderId}`, exact: true });
  await expect(item).toContainText('Offer outside-coverage delivery quote');
  const quote = await owner.client.mutation(api.delivery.offerQuote, { ...ref, expectedQuoteId: null, feePaise: 7500, reason: 'Exceptional delivery', operationId: crypto.randomUUID() });
  await expect(item).toContainText('Await shopper agreement to delivery quote');
  await owner.anonymous.mutation(api.delivery.agree, { ...ref, token: delivery.secret, quoteId: quote.quoteId });
  await expect(item).toHaveCount(0);
  const receipt = await owner.client.mutation(api.orders.recordReceipt, { ...ref, amountPaise: 127550, method: 'cash', reference: 'PRIVATE receipt reference', note: 'PRIVATE finance note', operationId: crypto.randomUUID() });
  await owner.anonymous.mutation(api.orderAdjustments.requestCancellation, { ...ref, token: delivery.secret, reason: 'Please cancel' });
  await expect(item).toContainText('Review cancellation request');
  await owner.client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: false, appointments: false, forms: false }, skip: true });
  await owner.client.mutation(api.sites.publish, { businessId });
  await page.reload();
  await expect(item).toContainText('Review cancellation request');
  await item.getByRole('link', { name: 'Open record', exact: true }).click();
  const order = page.getByRole('article', { name: 'Order for Outside coverage', exact: true });
  await order.getByLabel('Cancellation resolution', { exact: true }).fill('Owner confirms cancellation');
  await order.getByRole('button', { name: 'Confirm cancellation', exact: true }).click();
  await expect(order).toContainText('Cancellation: confirmed');
  await page.goto(`/dashboard/${businessId}/activity`);
  await expect(item).toContainText('Review external refund');
  await owner.client.mutation(api.orderAdjustments.approveRefund, { ...ref, receiptId: receipt.receiptId, amountPaise: 127550, reason: 'Approved separately', operationId: crypto.randomUUID() });
  await expect(item).toContainText('Record approved external refund');
  let snapshot = await owner.client.query(api.businessActivity.snapshot, { businessId, currentMinute: Date.now() });
  expect(snapshot.events.some(event => event.event === 'External order refund recorded')).toBe(false);
  await owner.client.mutation(api.orderAdjustments.recordRefund, { ...ref, amountPaise: 127550, method: 'upi', reference: '', note: 'PRIVATE refund note', operationId: crypto.randomUUID() });
  await expect(item).toHaveCount(0);
  snapshot = await owner.client.query(api.businessActivity.snapshot, { businessId, currentMinute: Date.now() });
  expect(snapshot.events.filter(event => event.kind === 'order').map(event => event.event)).toEqual(expect.arrayContaining(['Order requested', 'Request accepted', 'Delivery quote offered', 'Delivery quote agreed', 'External order receipt recorded', 'Cancellation requested', 'Cancellation confirmed', 'External refund approved', 'External order refund recorded']));
  expect(snapshot.events.find(event => event.event === 'External order receipt recorded')?.at).toBe(receipt.recordedAt);
  expect(snapshot.events.find(event => event.event === 'Delivery quote offered')?.at).toBe(quote.quotedAt);
  expect(JSON.stringify(snapshot)).not.toMatch(/PRIVATE|tokenHash|submissionHash|Signature|operationId|reviewKey|actorId|contact|note/);

  // Existing fulfilled work also survives withdrawal, and a refund does not restock it.
  await owner.client.mutation(api.capabilities.save, { businessId, capabilities: all });
  const preview = await owner.client.mutation(api.capabilities.preview, { businessId });
  await owner.client.mutation(api.capabilities.approve, { businessId, revision: preview.revision });
  await owner.client.mutation(api.sites.publish, { businessId });
  const returned = await stock.request('Returned merchandise'), returnRef = { businessId, orderId: returned.orderId };
  await owner.client.mutation(api.orders.accept, returnRef);
  await owner.client.mutation(api.orders.fulfill, returnRef);
  await owner.client.mutation(api.orderAdjustments.approveReturn, { ...returnRef, reason: 'Full returned goods', operationId: crypto.randomUUID() });
  const returnItem = page.getByRole('article', { name: `Attention order-${returned.orderId}`, exact: true });
  await expect(returnItem).toContainText('Review approved return; restock only received sellable units');
  await owner.client.mutation(api.orderAdjustments.restockReturn, { ...returnRef, note: 'All received sellable', operationId: crypto.randomUUID() });
  await expect(returnItem).toHaveCount(0);
  snapshot = await owner.client.query(api.businessActivity.snapshot, { businessId, currentMinute: Date.now() });
  expect(snapshot.events.map(event => event.event)).toEqual(expect.arrayContaining(['Order fulfilled', 'Merchandise return approved', 'Sellable return restocked']));
  const activity = page.getByRole('region', { name: 'Business activity', exact: true });
  await activity.getByLabel('Activity type', { exact: true }).selectOption('order');
  await activity.getByLabel('From date (UTC)', { exact: true }).fill('2020-01-01');
  await activity.getByLabel('Through date (UTC)', { exact: true }).fill('2020-01-01');
  await expect(activity.getByText('No recorded events match in the loaded history.', { exact: true })).toBeVisible();
});

const now = Date.parse('2030-01-07T03:30:00Z');
const hours = Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 1020 }));
async function scheduling(owner: Awaited<ReturnType<typeof prepare>>) {
  const { businessId, client } = owner;
  async function capacity(value: number) { await client.mutation(api.appointments.saveSettings, { businessId, timeZone: 'Asia/Kolkata', capacity: value, durationMinutes: 30, afterBufferMinutes: 10, startSpacingMinutes: 10, minimumNoticeMinutes: 0, horizonDays: 14, hours }); }
  await capacity(2);
  const serviceId = await client.mutation(api.appointments.saveService, { businessId, details: { name: 'Attention cut', description: 'Booked terms', pricePaise: 45000, durationMinutes: null, afterBufferMinutes: null } });
  await client.mutation(api.appointments.publishService, { businessId, serviceId, publish: true });
  async function book(name: string, source: 'phone' | 'walk-in' = 'phone', localStartsAt = '2030-01-07T10:00') { return client.mutation(api.appointmentManual.book, { businessId, serviceId, source, localStartsAt, visitorName: name }); }
  return { serviceId, capacity, book };
}

test('actual appointment conflicts survive acknowledgement and exact older records keep later change and refund history', async ({ page, browser }) => {
  test.setTimeout(150000);
  const owner = await prepare(page, 'attention-appointments.localhost'), schedule = await scheduling(owner);
  const appointmentId = await schedule.book('Attention client'), reference = { businessId: owner.businessId, appointmentId };
  await schedule.book('Other protected client', 'walk-in');
  for (let i = 0; i < 51; i++) {
    const later = await schedule.book(`Later cancelled ${i}`, 'walk-in', '2030-01-07T11:00');
    await owner.client.mutation(api.appointmentChanges.ownerCancel, { businessId: owner.businessId, appointmentId: later, expectedVersion: 0 });
  }
  await schedule.capacity(1);
  await page.goto(`/dashboard/${owner.businessId}/activity`);
  const item = page.getByRole('region', { name: 'Needs attention', exact: true }).getByRole('article', { name: `Attention appointment-${appointmentId}`, exact: true });
  await expect(item).toContainText('Resolve appointment resource conflict');
  await item.getByRole('link', { name: 'Open record', exact: true }).click();
  await expect(page).toHaveURL(`/dashboard/${owner.businessId}/appointments/${appointmentId}`);
  const booking = page.getByRole('article', { name: 'Appointment for Attention client', exact: true });
  await expect(booking).toContainText('Resource conflict');
  const review = await owner.client.query(api.appointmentConflicts.inspect, { ...reference, currentMinute: now });
  const second = await browser.newContext();
  try {
    const secondPage = await second.newPage(); await signIn(secondPage, 'a'); const secondClient = await directClient(secondPage);
    const acknowledgement = { ...reference, reviewKey: review.reviewKey, note: 'PRIVATE review note', keepCommitment: true };
    await Promise.all([owner.client.mutation(api.appointmentConflicts.acknowledge, acknowledgement), secondClient.mutation(api.appointmentConflicts.acknowledge, acknowledgement)]);
    await page.goto(`/dashboard/${owner.businessId}/activity`);
    await expect(item).toContainText('Resolve appointment resource conflict');
    await schedule.capacity(2);
    await expect(item).toHaveCount(0);
    await owner.client.mutation(api.appointments.saveService, { businessId: owner.businessId, serviceId: schedule.serviceId, details: { name: 'Attention cut', description: 'Booked terms', pricePaise: 46000, durationMinutes: null, afterBufferMinutes: null } });
    await owner.client.mutation(api.appointments.publishService, { businessId: owner.businessId, serviceId: schedule.serviceId, publish: true });
    await expect(item).toContainText('Review booked appointment terms');
    const terms = await owner.client.query(api.appointmentConflicts.inspect, { ...reference, currentMinute: now });
    await owner.client.mutation(api.appointmentConflicts.acknowledge, { ...reference, reviewKey: terms.reviewKey, note: 'Honor the saved service price', keepCommitment: true });
    await expect(item).toHaveCount(0);
    clockChanged = true; await setAppointmentClock('2030-01-07T03:31:00Z');
    await page.goto(`/dashboard/${owner.businessId}/appointments/${appointmentId}`);
    const move = { ...reference, expectedVersion: 0, startsAt: Date.parse('2030-01-07T12:00:00+05:30') };
    await owner.client.mutation(api.appointmentChanges.ownerReschedule, move);
    await expect(booking).toContainText('7 Jan 2030, 12:00 GMT+5:30');
    await booking.getByRole('button', { name: 'Reschedule history', exact: true }).click();
    await expect(booking.getByRole('region', { name: 'Reschedule history', exact: true })).toContainText('Rescheduled by owner');
    await Promise.all([owner.client.mutation(api.appointmentChanges.ownerReschedule, move), secondClient.mutation(api.appointmentChanges.ownerReschedule, move)]);
    await expect(owner.client.mutation(api.appointmentChanges.ownerReschedule, { ...move, expectedVersion: 1, startsAt: Date.parse('2030-01-07T08:00:00+05:30') })).rejects.toThrow(/within current booking/);
    let snapshot = await owner.client.query(api.businessActivity.snapshot, { businessId: owner.businessId, currentMinute: now + 60000 });
    const moves = snapshot.events.filter(event => event.event === 'Appointment rescheduled');
    expect(moves).toHaveLength(1); expect(moves[0].at).toBe(now + 60000);
    expect(snapshot.events.some(event => event.event === 'Appointment configuration acknowledged')).toBe(true);
    const receiptId = await owner.client.mutation(api.appointmentPayments.recordReceipt, { ...reference, requestKey: crypto.randomUUID(), amountPaise: 45000, method: 'cash', note: 'PRIVATE appointment finance' });
    await booking.getByRole('button', { name: 'Cancel appointment as owner', exact: true }).click();
    await expect(booking).toContainText('Status: Cancelled');
    await page.goto(`/dashboard/${owner.businessId}/activity`);
    await expect(item).toContainText('Review cancelled appointment external refund');
    await owner.client.mutation(api.appointmentPayments.recordRefund, { ...reference, receiptId, requestKey: crypto.randomUUID(), amountPaise: 45000, method: 'upi', note: 'PRIVATE refund finance', ownerApproved: true });
    await expect(item).toHaveCount(0);
    snapshot = await owner.client.query(api.businessActivity.snapshot, { businessId: owner.businessId, currentMinute: now + 60000 });
    const phoneEvents: string[] = [];
    let cursor: string | null = null;
    do {
      const result: FunctionReturnType<typeof api.businessActivity.history> = await owner.client.query(api.businessActivity.history, { businessId: owner.businessId, kind: 'appointment', source: 'phone', paginationOpts: { numItems: 20, cursor } });
      phoneEvents.push(...result.page.map(event => event.event)); cursor = result.isDone ? null : result.continueCursor;
    } while (cursor);
    expect(phoneEvents).toEqual(expect.arrayContaining(['Appointment confirmed', 'Appointment cancelled', 'External appointment receipt recorded', 'External appointment refund recorded', 'Appointment rescheduled']));
    expect(JSON.stringify(snapshot)).not.toMatch(/PRIVATE|tokenHash|operationId|reviewKey|recordedBy|contact|note/);
    const activity = page.getByRole('region', { name: 'Business activity', exact: true });
    await activity.getByLabel('Activity source', { exact: true }).selectOption('phone');
    await expect(activity.getByText('Appointment rescheduled', { exact: true })).toBeVisible();
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${owner.businessId}/appointments/${appointmentId}`)}`);
    await expect(page).toHaveURL(`/dashboard/${owner.businessId}/appointments/${appointmentId}`);
  } finally { await second.close(); }
});

test('zero allocation and a withdrawn pending request reach exact older stock actions without a low-stock threshold', async ({ page }) => {
  test.setTimeout(120000);
  const owner = await prepare(page, 'attention-stock.localhost'), stock = await merchandise(page, owner);
  const pending = await stock.request('Pending stock decision');
  for (let i = 0; i < 51; i++) {
    const product = await owner.client.mutation(api.products.save, { businessId: owner.businessId, name: `Later healthy listing ${i}`, description: 'Available merchandise', pricePaise: 120050, photoIds: stock.product.photoIds, variants: [{ size: 'M', color: 'Blue' }] });
    await owner.client.mutation(api.stock.adjust, { businessId: owner.businessId, productId: product.productId, variantId: product.variants[0].id, reason: 'opening', quantity: 1, note: 'Healthy allocation', expectedRevision: 0, operationId: crypto.randomUUID() });
    await owner.client.mutation(api.products.review, { businessId: owner.businessId, productId: product.productId });
    await owner.client.mutation(api.products.publish, { businessId: owner.businessId, productId: product.productId, revision: product.revision });
  }
  await owner.client.mutation(api.stock.adjust, { ...stock.reference, reason: 'correction', quantity: 0, note: 'None left allocated', operationId: crypto.randomUUID(), expectedRevision: 1 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/dashboard/${owner.businessId}/activity`);
  const item = page.getByRole('region', { name: 'Needs attention', exact: true }).getByRole('article', { name: `Attention stock-${stock.reference.variantId}`, exact: true });
  await expect(item).toContainText('No available online allocation');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await owner.client.mutation(api.capabilities.save, { businessId: owner.businessId, capabilities: { commerce: false, appointments: false, forms: false }, skip: true });
  await owner.client.mutation(api.sites.publish, { businessId: owner.businessId });
  await expect(item).toContainText('Insufficient online allocation for a pending request');
  await item.getByRole('link', { name: 'Open record', exact: true }).click();
  await expect(page).toHaveURL(`/dashboard/${owner.businessId}/products/${stock.reference.productId}/stock/${stock.reference.variantId}`);
  const allocation = page.getByRole('region', { name: 'Online stock allocation', exact: true });
  await expect(allocation.getByRole('heading', { name: 'Attention linen', exact: true })).toBeVisible();
  await expect(allocation.getByRole('heading', { name: 'M · Blue', exact: true })).toBeVisible();
  await expect(allocation).toContainText('Available online: 0');
  await allocation.getByLabel('Quantity', { exact: true }).fill('2');
  await allocation.getByLabel('Reason note', { exact: true }).fill('Two fresh online units');
  await allocation.getByRole('button', { name: 'Record adjustment', exact: true }).click();
  await expect(allocation).toContainText('Available online: 2');
  await page.goto(`/dashboard/${owner.businessId}/activity`);
  await expect(page.getByRole('region', { name: 'Needs attention', exact: true })).toBeVisible();
  await expect(item).toHaveCount(0);
  await expect(page.getByRole('article', { name: `Attention order-${pending.orderId}`, exact: true })).toContainText('Decide pending request');
  const activity = page.getByRole('region', { name: 'Business activity', exact: true });
  await activity.getByLabel('Activity type', { exact: true }).selectOption('stock');
  await expect(page.getByRole('article', { name: `Attention order-${pending.orderId}`, exact: true })).toContainText('Decide pending request');
  await expect(activity.getByText('Online stock correction', { exact: true })).toBeVisible();
  await expect(activity.getByText('Online stock restock', { exact: true })).toBeVisible();
  await page.goto(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${owner.businessId}/products/${stock.reference.productId}/stock/${stock.reference.variantId}`)}`);
  await expect(page).toHaveURL(`/dashboard/${owner.businessId}/products/${stock.reference.productId}/stock/${stock.reference.variantId}`);
});

test('attention and exact source reads independently reject foreign businesses, private bearers, outsiders and revoked owners', async ({ page, browser }) => {
  test.setTimeout(150000);
  const owner = await prepare(page, 'attention-access-a.localhost'), stock = await merchandise(page, owner), schedule = await scheduling(owner);
  const saved = await stock.request('PRIVATE owner A order'), appointmentId = await schedule.book('PRIVATE owner A visitor');
  await owner.inquire('PRIVATE inquiry answer');
  const submissionId = (await owner.client.query(api.forms.listSubmissions, { businessId: owner.businessId, formId: owner.formId, paginationOpts: { numItems: 20, cursor: null } })).page[0].submissionId;
  const context = await browser.newContext(), outsiderContext = await browser.newContext();
  try {
    const pageB = await context.newPage(), outsiderPage = await outsiderContext.newPage();
    const foreign = await prepare(pageB, 'attention-access-b.localhost', 'b');
    await signIn(outsiderPage, 'outsider'); const outsider = await directClient(outsiderPage);
    const snapshotArgs = { businessId: owner.businessId, currentMinute: now };
    const orderArgs = { businessId: owner.businessId, orderId: saved.orderId }, bookingArgs = { businessId: owner.businessId, appointmentId };
    const reviewArgs = { businessId: owner.businessId, formId: owner.formId, submissionId };
    async function denied(client: ConvexHttpClient) {
      await expect(client.query(api.businessActivity.snapshot, snapshotArgs)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.mutation(api.businessActivity.prepare, { businessId: owner.businessId })).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.query(api.businessActivity.attention, { ...snapshotArgs, paginationOpts: { numItems: 20, cursor: null } })).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.query(api.businessActivity.history, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.query(api.orders.ownerGet, orderArgs)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.query(api.appointments.ownerGet, bookingArgs)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.query(api.appointmentChanges.history, { ...bookingArgs, paginationOpts: { numItems: 20, cursor: null } })).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.mutation(api.forms.markReviewed, reviewArgs)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.query(api.stock.get, stock.reference)).rejects.toThrow(/Sign in again|unavailable/);
      await expect(client.query(api.stock.describe, stock.reference)).rejects.toThrow(/Sign in again|unavailable/);
    }
    // A valid private order read grants no owner authority.
    expect(await owner.anonymous.query(api.orders.privateView, { ...orderArgs, token: saved.secret }).then(result => !!result)).toBe(true);
    await denied(owner.anonymous); await denied(outsider); await denied(foreign.client);
    await expect(foreign.client.query(api.orders.ownerGet, { ...orderArgs, businessId: foreign.businessId })).rejects.toThrow(/Order unavailable/);
    await expect(foreign.client.query(api.appointments.ownerGet, { ...bookingArgs, businessId: foreign.businessId })).rejects.toThrow(/Appointment unavailable/);
    await expect(foreign.client.query(api.appointmentChanges.history, { ...bookingArgs, businessId: foreign.businessId, paginationOpts: { numItems: 20, cursor: null } })).rejects.toThrow(/Appointment unavailable/);
    await expect(foreign.client.mutation(api.forms.markReviewed, { businessId: foreign.businessId, formId: foreign.formId, submissionId })).rejects.toThrow(/Submission unavailable/);
    await expect(owner.client.mutation(api.forms.markReviewed, { ...reviewArgs, formId: foreign.formId })).rejects.toThrow(/Form unavailable/);
    await expect(foreign.client.query(api.stock.describe, { ...stock.reference, businessId: foreign.businessId })).rejects.toThrow(/product is unavailable/);
    const empty = await foreign.client.query(api.businessActivity.snapshot, { businessId: foreign.businessId, currentMinute: now });
    expect(empty.attention).toEqual([]); expect(empty.events).toEqual([]);
    await pageB.goto(`/dashboard/${foreign.businessId}/orders/${saved.orderId}`);
    await expect(pageB.getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
    await expect(pageB.getByText('PRIVATE owner A order', { exact: true })).toHaveCount(0);
    await Promise.all([owner.client.mutation(api.forms.markReviewed, reviewArgs), owner.client.mutation(api.forms.markReviewed, reviewArgs)]);
    const reviewed = await owner.client.query(api.forms.getSubmission, reviewArgs);
    await owner.client.mutation(api.forms.markReviewed, reviewArgs);
    expect(await owner.client.query(api.forms.getSubmission, reviewArgs)).toEqual(reviewed);
    const snapshot = await owner.client.query(api.businessActivity.snapshot, snapshotArgs);
    expect(snapshot.events.filter(event => event.event === 'Inquiry reviewed')).toHaveLength(1);
    expect(JSON.stringify(snapshot)).not.toMatch(/PRIVATE owner A visitor|PRIVATE inquiry answer|tokenHash|submissionHash|Signature|operationId|reviewKey|recordedBy|reviewedBy|contact|note/);
    await page.goto(`/dashboard/${foreign.businessId}/activity?businessId=${owner.businessId}#${owner.businessId}`);
    await expect(page.getByRole('heading', { name: 'Workspace unavailable', exact: true })).toBeVisible();
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(`/dashboard/${owner.businessId}/activity?businessId=${foreign.businessId}`)}`);
    await expect(page).toHaveURL('/dashboard');
    await ownerAccess(owner.identity, false);
    await denied(owner.client);
  } finally { await context.close(); await outsiderContext.close(); }
});

test('unresolved inquiry work continues beyond the first backend page without showing irrelevant capabilities', async ({ page }) => {
  test.setTimeout(120000);
  const owner = await prepare(page, 'attention-bounds.localhost');
  await owner.client.mutation(api.capabilities.save, { businessId: owner.businessId, capabilities: { commerce: false, appointments: false, forms: true } });
  const preview = await owner.client.mutation(api.capabilities.preview, { businessId: owner.businessId });
  await owner.client.mutation(api.capabilities.approve, { businessId: owner.businessId, revision: preview.revision });
  await owner.client.mutation(api.sites.publish, { businessId: owner.businessId });
  await owner.inquire('Earliest inquiry beyond the first page');
  const oldest = (await owner.client.query(api.forms.listSubmissions, { businessId: owner.businessId, formId: owner.formId, paginationOpts: { numItems: 1, cursor: null } })).page[0];
  for (let i = 0; i < 51; i++) await owner.inquire(`Later unresolved inquiry ${i}`);
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/dashboard/${owner.businessId}/activity`);
  const activity = page.getByRole('region', { name: 'Business activity', exact: true });
  await expect(activity.getByLabel('Activity type', { exact: true }).locator('option')).toHaveText(['All relevant types', 'Inquiries']);
  await expect(page.getByRole('link', { name: 'All order requests', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'All appointment records', exact: true })).toHaveCount(0);
  const attention = page.getByRole('region', { name: 'Needs attention', exact: true });
  await expect(attention.getByRole('article')).toHaveCount(20);
  await attention.getByRole('button', { name: 'Show more attention items', exact: true }).click();
  await expect(attention.getByRole('article')).toHaveCount(40);
  await attention.getByRole('button', { name: 'Show more attention items', exact: true }).click();
  await expect(attention.getByRole('article')).toHaveCount(52);
  const item = attention.getByRole('article', { name: `Attention inquiry-${oldest.submissionId}`, exact: true });
  await item.getByRole('link', { name: 'Open record', exact: true }).click();
  await expect(page.getByText('Earliest inquiry beyond the first page', { exact: true })).toBeVisible();
});

test('older unreviewed inquiries stay actionable and backend history continuation returns every exact action', async ({ page }) => {
  test.setTimeout(120000);
  const owner = await prepare(page, 'attention-history-continuation.localhost');
  await owner.inquire('Old unresolved inquiry');
  const scope = { businessId: owner.businessId, formId: owner.formId };
  const oldest = (await owner.client.query(api.forms.listSubmissions, { ...scope, paginationOpts: { numItems: 1, cursor: null } })).page[0];
  const expected = new Set([`inquiry-${oldest.submissionId}-received`]);
  for (let i = 0; i < 51; i++) {
    await owner.inquire(`Already resolved inquiry ${i}`);
    const row = (await owner.client.query(api.forms.listSubmissions, { ...scope, paginationOpts: { numItems: 1, cursor: null } })).page[0];
    await owner.client.mutation(api.forms.markReviewed, { ...scope, submissionId: row.submissionId });
    expected.add(`inquiry-${row.submissionId}-received`); expected.add(`inquiry-${row.submissionId}-reviewed`);
  }
  const snapshot = await owner.client.query(api.businessActivity.snapshot, { businessId: owner.businessId, currentMinute: now });
  expect(snapshot.attention.filter(row => row.kind === 'inquiry').map(row => row.id)).toEqual([`inquiry-${oldest.submissionId}`]);
  let cursor: string | null = null;
  const ids: string[] = [], timestamps: number[] = [];
  do {
    const result: FunctionReturnType<typeof api.businessActivity.history> = await owner.client.query(api.businessActivity.history, { businessId: owner.businessId, kind: 'inquiry', source: 'website', paginationOpts: { numItems: 7, cursor } });
    ids.push(...result.page.map(row => row.id)); timestamps.push(...result.page.map(row => row.at));
    cursor = result.isDone ? null : result.continueCursor;
    expect(ids.length).toBeLessThanOrEqual(103);
  } while (cursor);
  expect(new Set(ids)).toEqual(expected); expect(ids).toHaveLength(103);
  expect(timestamps.every((at, i) => i === 0 || timestamps[i - 1] >= at)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/dashboard/${owner.businessId}/activity`);
  const item = page.getByRole('article', { name: `Attention inquiry-${oldest.submissionId}`, exact: true });
  await item.getByRole('link', { name: 'Open record', exact: true }).click();
  await page.getByRole('button', { name: 'Mark reviewed', exact: true }).click();
  await expect(page.getByText('Inquiry reviewed.', { exact: true })).toBeVisible();
  await page.goto(`/dashboard/${owner.businessId}/activity`);
  await expect(item).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Needs attention', exact: true })).toContainText('No attention items.');
  expect(await owner.client.query(api.businessActivity.history, { businessId: owner.businessId, kind: 'inquiry', source: 'website', paginationOpts: { numItems: 7, cursor: null } }).then(result => result.page.some(row => row.id === `inquiry-${oldest.submissionId}-reviewed`))).toBe(true);
});

test('historical dates find an older appointment action beyond fifty newer resolved records on a phone', async ({ page }) => {
  test.setTimeout(150000);
  const owner = await prepare(page, 'attention-historical-date.localhost'), schedule = await scheduling(owner);
  const first = await schedule.book('January seventh booking');
  clockChanged = true; await setAppointmentClock('2030-01-08T03:30:00Z');
  const expected = new Set<string>();
  for (let i = 0; i < 51; i++) {
    const later = await schedule.book(`January eighth cancelled ${i}`, 'phone', '2030-01-08T10:00');
    await owner.client.mutation(api.appointmentChanges.ownerCancel, { businessId: owner.businessId, appointmentId: later, expectedVersion: 0 });
    expected.add(`appointment-${later}-confirmed`); expected.add(`appointment-${later}-cancelled`);
  }
  let cursor: string | null = null;
  const actions: string[] = [];
  do {
    const result: FunctionReturnType<typeof api.businessActivity.history> = await owner.client.query(api.businessActivity.history, { businessId: owner.businessId, kind: 'appointment', source: 'phone', from: Date.parse('2030-01-08T00:00:00Z'), through: Date.parse('2030-01-09T00:00:00Z'), paginationOpts: { numItems: 7, cursor } });
    actions.push(...result.page.map(row => row.id)); cursor = result.isDone ? null : result.continueCursor;
    expect(actions.length).toBeLessThanOrEqual(102);
  } while (cursor);
  expect(actions).toHaveLength(102); expect(new Set(actions)).toEqual(expected);
  const history = await owner.client.query(api.businessActivity.history, { businessId: owner.businessId, kind: 'appointment', source: 'phone', from: Date.parse('2030-01-07T00:00:00Z'), through: Date.parse('2030-01-08T00:00:00Z'), paginationOpts: { numItems: 20, cursor: null } });
  expect(history.page.map(row => row.id)).toEqual([`appointment-${first}-confirmed`]); expect(history.isDone).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/dashboard/${owner.businessId}/activity`);
  const activity = page.getByRole('region', { name: 'Business activity', exact: true });
  await activity.getByLabel('Activity type', { exact: true }).selectOption('appointment');
  await activity.getByLabel('Activity source', { exact: true }).selectOption('phone');
  await activity.getByLabel('From date (UTC)', { exact: true }).fill('2030-01-07');
  await activity.getByLabel('Through date (UTC)', { exact: true }).fill('2030-01-07');
  const event = activity.getByRole('article', { name: `Activity appointment-${first}-confirmed`, exact: true });
  await expect(event).toBeVisible();
  await event.getByRole('link', { name: 'Open record', exact: true }).click();
  await expect(page.getByRole('article', { name: 'Appointment for January seventh booking', exact: true })).toBeVisible();
});


test('uninitialized stock attention continues inside a hundred-variant product without skipping later variants', async ({ page }) => {
  test.setTimeout(120000);
  const owner = await prepare(page, 'attention-many-variants.localhost'), stock = await merchandise(page, owner);
  const product = await owner.client.mutation(api.products.save, { businessId: owner.businessId, name: 'Hundred variants without allocation', description: 'Allocate each intended variant', pricePaise: 10000, photoIds: stock.product.photoIds, variants: Array.from({ length: 100 }, (_, i) => ({ size: `Size ${i}`, color: 'Blue' })) });
  await owner.client.mutation(api.products.review, { businessId: owner.businessId, productId: product.productId });
  await owner.client.mutation(api.products.publish, { businessId: owner.businessId, productId: product.productId, revision: product.revision });
  const expected = new Set(product.variants.map(variant => `stock-${variant.id}`)), found: string[] = [];
  let cursor: string | null = null;
  do {
    const result: FunctionReturnType<typeof api.businessActivity.attention> = await owner.client.query(api.businessActivity.attention, { businessId: owner.businessId, currentMinute: now, paginationOpts: { numItems: 7, cursor } });
    found.push(...result.page.map(row => row.id)); cursor = result.isDone ? null : result.continueCursor;
    expect(found.length).toBeLessThanOrEqual(100);
  } while (cursor);
  expect(found).toHaveLength(100); expect(new Set(found)).toEqual(expected);
});
