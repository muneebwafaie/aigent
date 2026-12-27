import { test, expect, type Page } from '@playwright/test';
import { ConvexHttpClient } from 'convex/browser';
import { signIn, directClient, provisionCapabilityBusiness, ownerAccess } from './support';
import { setAppointmentClock } from './appointment-clock';
import { visible, containsText, privateHref } from './private-assertions';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

const fixtures: Awaited<ReturnType<typeof provisionCapabilityBusiness>>[] = [];
let clockChanged = false;
async function advance(instant: string) { clockChanged = true; await setAppointmentClock(instant); }
test.afterEach(async () => { if (clockChanged) { await setAppointmentClock('2030-01-07T03:30:00Z'); clockChanged = false; } for (const identity of fixtures.splice(0)) await ownerAccess(identity, false); });
const now = Date.parse('2030-01-07T03:30:00Z');
const instant = (time: string) => Date.parse(`2030-01-07T${time}:00+05:30`);
const hours = Array.from({ length: 7 }, () => ({ closed: false, open: 540, close: 1020 }));
async function prepare(page: Page, hostname: string, role: 'a' | 'b' = 'a') {
  const identity = await provisionCapabilityBusiness(await signIn(page, role)); fixtures.push(identity);
  const businessId = identity.businessId as Id<'businesses'>;
  await page.goto(`/dashboard/${businessId}`);
  await expect(page.getByRole('heading', { name: 'Capability review fixture', exact: true })).toBeVisible();
  const client = await directClient(page);
  await client.mutation(api.capabilities.save, { businessId, capabilities: { commerce: false, appointments: true, forms: false } });
  const preview = await client.mutation(api.capabilities.preview, { businessId });
  await client.mutation(api.capabilities.approve, { businessId, revision: preview.revision });
  await client.mutation(api.sites.saveHostname, { businessId, hostname });
  await client.mutation(api.sites.saveDraft, { businessId, title: 'Attendance salon', description: 'Book a service', contact: 'Contact the salon' });
  await client.mutation(api.sites.publish, { businessId });
  await client.mutation(api.appointments.saveSettings, { businessId, timeZone: 'Asia/Kolkata', capacity: 1, durationMinutes: 30,
    afterBufferMinutes: 10, startSpacingMinutes: 10, minimumNoticeMinutes: 0, horizonDays: 14, hours });
  const serviceId = await client.mutation(api.appointments.saveService, { businessId, details: { name: 'Precision cut', description: 'Booked details', pricePaise: 45001, durationMinutes: null, afterBufferMinutes: null } });
  await client.mutation(api.appointments.publishService, { businessId, serviceId, publish: true });
  return { identity, businessId, client, serviceId, context: { businessId, hostname } };
}

test('scripted website visitor is attended and paid while its saved buffer and history remain protected', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'attendance-journey.localhost');
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const visitor = await context.newPage(); await visitor.clock.setFixedTime(now);
    await visitor.goto('http://attendance-journey.localhost:3000');
    await visitor.getByRole('button', { name: 'Choose Precision cut', exact: true }).click();
    await visitor.getByLabel('Appointment date').fill('2030-01-07');
    await visitor.getByRole('button', { name: '10:00', exact: true }).click();
    await visitor.getByLabel('Your name').fill('Scripted website visitor');
    await visitor.getByLabel('Phone number').fill('9876543210');
    await visitor.getByRole('button', { name: 'Confirm appointment', exact: true }).click();
    await visible(visitor.getByRole('heading', { name: 'Appointment confirmed', exact: true }));
    const href = await privateHref(visitor.getByRole('link', { name: 'Save your private appointment link' }));
    expect(Boolean(href)).toBe(true);
    const record = page.getByRole('article', { name: 'Appointment for Scripted website visitor', exact: true });
    await visible(record.getByText('Payment: Unpaid', { exact: true }));
    await advance('2030-01-07T05:00:00Z'); // 10:30, exactly the booked service end.
    await visible(record.getByRole('button', { name: 'Mark completed', exact: true }));
    await record.getByRole('button', { name: 'Mark completed', exact: true }).click();
    await visible(record.getByText('Attendance: Completed', { exact: true }));
    await visible(record.getByText('Payment: Unpaid', { exact: true }));
    const appointmentId = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0].appointmentId;
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const available = await anonymous.query(api.appointments.availability, { ...owner.context, serviceId: owner.serviceId, date: '2030-01-07', currentMinute: instant('10:30') });
    expect(available).not.toContain(instant('10:30')); expect(available).toContain(instant('10:40'));
    await expect(owner.client.mutation(api.appointmentManual.book, { businessId: owner.businessId, serviceId: owner.serviceId, source: 'walk-in', localStartsAt: '2030-01-07T10:30' })).rejects.toThrow(/no longer available/);
    await expect(anonymous.action(api.appointmentLinks.book, { ...owner.context, serviceId: owner.serviceId, startsAt: instant('10:30'), visitorName: 'Buffer contender', phone: '9876543211' }).then(() => undefined)).rejects.toThrow(/no longer available/);
    const switchModel = (model: 'staff' | 'capacity') => owner.client.mutation(api.appointments.saveSettings, { businessId: owner.businessId, model,
      timeZone: 'Asia/Kolkata', capacity: 1, durationMinutes: 30, afterBufferMinutes: 10, startSpacingMinutes: 10, minimumNoticeMinutes: 0, horizonDays: 14, hours });
    await expect(switchModel('staff')).rejects.toThrow(/model cannot change/);
    await owner.client.mutation(api.appointmentAvailability.addBreak, { businessId: owner.businessId, weekday: 1, open: 630, close: 640 });
    const review = await owner.client.query(api.appointmentConflicts.inspect, { businessId: owner.businessId, appointmentId, currentMinute: instant('10:30') });
    expect(review).toMatchObject({ active: true, resourceConflict: true, bookingPolicy: { model: 'capacity', capacity: 1, durationMinutes: 30, afterBufferMinutes: 10 } });
    await owner.client.mutation(api.appointmentConflicts.acknowledge, { businessId: owner.businessId, appointmentId, reviewKey: review.reviewKey, note: 'Keep completed service and its buffer', keepCommitment: true });
    const history = await owner.client.query(api.appointmentConflicts.history, { businessId: owner.businessId, appointmentId, paginationOpts: { numItems: 20, cursor: null } });
    expect(history.page).toHaveLength(1);
    await expect(owner.client.mutation(api.appointmentChanges.ownerCancel, { businessId: owner.businessId, appointmentId, expectedVersion: 0 })).rejects.toThrow(/Only a confirmed appointment/);
    await expect(owner.client.mutation(api.appointmentChanges.ownerReschedule, { businessId: owner.businessId, appointmentId, expectedVersion: 0, startsAt: instant('11:00') })).rejects.toThrow(/Completed or no-show/);
    await record.getByLabel('External payment method', { exact: true }).selectOption('cash');
    await record.getByLabel('Payment reference or note', { exact: true }).fill('Cash at the salon');
    await record.getByRole('button', { name: 'Record full external payment', exact: true }).click();
    await visible(record.getByText('Payment: Paid', { exact: true }));
    await containsText(record, 'Collected: ₹450.01');
    await containsText(record, 'Source: website');
    await containsText(record, 'Attendance: Completed');
    await containsText(record, 'Cash at the salon');
    await page.reload();
    await containsText(record, 'Collected: ₹450.01');
    const payment = await owner.client.query(api.appointmentPayments.ownerView, { businessId: owner.businessId, appointmentId });
    const receipt = payment.receipt!;
    const retry = { businessId: owner.businessId, appointmentId, requestKey: receipt.requestKey, amountPaise: 45001, method: 'cash' as const, note: 'Cash at the salon' };
    const retries = await Promise.all(Array.from({ length: 3 }, () => owner.client.mutation(api.appointmentPayments.recordReceipt, retry)));
    expect(retries).toEqual([receipt._id, receipt._id, receipt._id]);
    await expect(owner.client.mutation(api.appointmentPayments.recordReceipt, { ...retry, method: 'upi' })).rejects.toThrow(/different payment details/);
    await expect(owner.client.mutation(api.appointmentPayments.recordReceipt, { ...retry, note: 'Changed note' })).rejects.toThrow(/different payment details/);
    await expect(owner.client.mutation(api.appointmentPayments.recordReceipt, { ...retry, requestKey: 'another-receipt-key' })).rejects.toThrow(/already recorded/);
    for (const amountPaise of [45000, 45001.5, 0, -1, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(owner.client.mutation(api.appointmentPayments.recordReceipt, { ...retry, amountPaise })).rejects.toThrow(/integer INR paise/);
    }
    await owner.client.mutation(api.appointments.saveService, { businessId: owner.businessId, serviceId: owner.serviceId,
      details: { name: 'Later price', description: 'Later details', pricePaise: 99099, durationMinutes: 45, afterBufferMinutes: 20 } });
    await owner.client.mutation(api.appointments.publishService, { businessId: owner.businessId, serviceId: owner.serviceId, publish: true });
    expect(await owner.client.mutation(api.appointmentPayments.recordReceipt, retry)).toBe(receipt._id);
    expect((await owner.client.query(api.appointmentPayments.ownerView, { businessId: owner.businessId, appointmentId })).collectedPaise).toBe(45001);
    await containsText(record, 'Precision cut');
    await advance('2030-01-07T05:10:00Z'); // 10:40, exact half-open protected end.
    expect(await owner.client.query(api.appointmentConflicts.inspect, { businessId: owner.businessId, appointmentId, currentMinute: instant('10:40') })).toMatchObject({ active: false, resourceConflict: false, bookingPolicy: review.bookingPolicy });
    expect((await owner.client.query(api.appointmentConflicts.history, { businessId: owner.businessId, appointmentId, paginationOpts: { numItems: 20, cursor: null } })).page).toEqual(history.page);
    await switchModel('staff'); await switchModel('capacity');
    owner.client = await directClient(page);
    const phoneId = await owner.client.mutation(api.appointmentManual.book, { businessId: owner.businessId, serviceId: owner.serviceId, source: 'phone',
      localStartsAt: '2030-01-07T11:00', visitorName: 'Phone visitor', phone: '9876543211' });
    const phoneReceipt = { businessId: owner.businessId, appointmentId: phoneId, amountPaise: 99099, method: 'other' as const, note: 'External bank collection' };
    const race = await Promise.allSettled(['phone-receipt-first', 'phone-receipt-second'].map(requestKey => owner.client.mutation(api.appointmentPayments.recordReceipt, { ...phoneReceipt, requestKey })));
    expect(race.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(race.filter(result => result.status === 'rejected')).toHaveLength(1);
    const phonePayment = await owner.client.query(api.appointmentPayments.ownerView, { businessId: owner.businessId, appointmentId: phoneId });
    expect(phonePayment).toMatchObject({ collectedPaise: 99099, receipt: { source: 'phone', method: 'other', currency: 'INR', amountPaise: 99099, serviceName: 'Later price' } });
    await containsText(page.getByRole('article', { name: 'Appointment for Phone visitor', exact: true }), 'Attendance: Confirmed');
    try { await visitor.goto(`http://localhost:3000${href}`); } catch { throw new Error('Private appointment navigation failed.'); }
    await containsText(visitor.locator('main'), 'Precision cut');
    await containsText(visitor.locator('main'), 'Attendance: Completed');
    const access = Object.fromEntries(new URLSearchParams(href!.split('#')[1]));
    const privateView = await anonymous.query(api.appointments.privateView, { businessId: access.businessId, appointmentId: access.appointmentId, token: access.token });
    expect(Object.keys(privateView!).some(key => /receipt|refund|note|recordedBy/i.test(key))).toBe(false);
  } finally { await context.close(); }
});

test('anonymous walk-in UPI receipts and explicit owner-approved full refunds remain separate from attendance', async ({ page }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'attendance-refund.localhost');
  await page.setViewportSize({ width: 390, height: 844 });
  const manual = page.getByRole('region', { name: 'Manual appointment', exact: true });
  await manual.getByLabel('Manual service').selectOption(owner.serviceId);
  await manual.getByLabel('Appointment source').selectOption('walk-in');
  await manual.getByLabel('Manual appointment starts').fill('2030-01-07T10:00');
  await manual.getByRole('button', { name: 'Confirm manual appointment', exact: true }).click();
  await visible(manual.getByText('Manual appointment confirmed.', { exact: true }));
  const record = page.getByRole('article', { name: 'Appointment for Unnamed visitor', exact: true });
  await containsText(record, 'Not provided');
  await record.getByLabel('External payment method', { exact: true }).selectOption('upi');
  await record.getByLabel('Payment reference or note', { exact: true }).fill('UPI collection private reference');
  await record.getByRole('button', { name: 'Record full external payment', exact: true }).click();
  await visible(record.getByText('Payment: Paid', { exact: true }));
  await containsText(record, 'Attendance: Confirmed');
  await visible(record.getByLabel('I approve this full refund and confirm the money was returned externally', { exact: true }));
  await record.getByLabel('I approve this full refund and confirm the money was returned externally', { exact: true }).check();
  await record.getByLabel('External refund method', { exact: true }).selectOption('upi');
  await record.getByLabel('Refund reference or note', { exact: true }).fill('Owner approved external return');
  await record.getByRole('button', { name: 'Record approved full external refund', exact: true }).click();
  await visible(record.getByText('Payment: Refunded', { exact: true }));
  await containsText(record, 'Collected: ₹450.01');
  await containsText(record, 'Refunded: ₹450.01');
  await containsText(record, 'Net collected: ₹0.00');
  await containsText(record, 'Attendance: Confirmed');
  await containsText(record, 'Source: walk-in');
  await page.reload();
  await containsText(record, 'Owner approved external return');
  const appointmentId = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page[0].appointmentId;
  const payment = await owner.client.query(api.appointmentPayments.ownerView, { businessId: owner.businessId, appointmentId });
  expect(payment).toMatchObject({ collectedPaise: 45001, refundedPaise: 45001, netPaise: 0, outstandingPaise: 0,
    receipt: { source: 'walk-in', method: 'upi', amountPaise: 45001 }, refund: { source: 'walk-in', method: 'upi', amountPaise: 45001, ownerApproved: true } });
  const refund = payment.refund!;
  const retry = { businessId: owner.businessId, appointmentId, receiptId: payment.receipt!._id, amountPaise: 45001,
    method: 'upi' as const, note: 'Owner approved external return', ownerApproved: true, requestKey: refund.requestKey };
  expect(await Promise.all(Array.from({ length: 3 }, () => owner.client.mutation(api.appointmentPayments.recordRefund, retry)))).toEqual([refund._id, refund._id, refund._id]);
  await expect(owner.client.mutation(api.appointmentPayments.recordRefund, { ...retry, ownerApproved: false })).rejects.toThrow(/owner approval/);
  await expect(owner.client.mutation(api.appointmentPayments.recordRefund, { ...retry, method: 'cash' })).rejects.toThrow(/different payment details/);
  await expect(owner.client.mutation(api.appointmentPayments.recordRefund, { ...retry, note: 'Changed refund note' })).rejects.toThrow(/different payment details/);
  await expect(owner.client.mutation(api.appointmentPayments.recordRefund, { ...retry, amountPaise: 45000 })).rejects.toThrow(/full receipt.*integer INR paise/);
  await expect(owner.client.mutation(api.appointmentPayments.recordRefund, { ...retry, requestKey: 'another-refund-key' })).rejects.toThrow(/refund is already recorded/);
  await expect(owner.client.mutation(api.appointmentPayments.recordRefund, { ...retry, requestKey: payment.receipt!.requestKey })).rejects.toThrow(/different payment details/);
  const ledger = await owner.client.query(api.appointmentPayments.ownerLedger, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } });
  expect(ledger.page.map(row => ({ kind: row.kind, amount: row.amountPaise, source: row.source, method: row.method }))).toEqual([
    { kind: 'refund', amount: 45001, source: 'walk-in', method: 'upi' }, { kind: 'receipt', amount: 45001, source: 'walk-in', method: 'upi' },
  ]);
  expect(ledger.page.every(row => Boolean(row.recordedBy) && row.recordedAt === now)).toBe(true);
  expect(await owner.client.mutation(api.appointmentPayments.recordReceipt, { businessId: owner.businessId, appointmentId,
    requestKey: payment.receipt!.requestKey, amountPaise: 45001, method: 'upi', note: 'UPI collection private reference' })).toBe(payment.receipt!._id);
  const phoneId = await owner.client.mutation(api.appointmentManual.book, { businessId: owner.businessId, serviceId: owner.serviceId, source: 'phone', localStartsAt: '2030-01-07T11:00' });
  const phoneReceipt = await owner.client.mutation(api.appointmentPayments.recordReceipt, { businessId: owner.businessId, appointmentId: phoneId, requestKey: 'phone-other-receipt', amountPaise: 45001, method: 'other', note: 'External phone booking collection' });
  const competing = { businessId: owner.businessId, appointmentId: phoneId, receiptId: phoneReceipt, amountPaise: 45001, method: 'cash' as const, note: 'Owner approved cash return', ownerApproved: true };
  const race = await Promise.allSettled(['refund-race-first', 'refund-race-second'].map(requestKey => owner.client.mutation(api.appointmentPayments.recordRefund, { ...competing, requestKey })));
  expect(race.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(race.filter(result => result.status === 'rejected')).toHaveLength(1);
  expect(await owner.client.query(api.appointmentPayments.ownerView, { businessId: owner.businessId, appointmentId: phoneId })).toMatchObject({
    collectedPaise: 45001, refundedPaise: 45001, netPaise: 0, receipt: { source: 'phone', method: 'other' }, refund: { source: 'phone', method: 'cash' },
  });
});
