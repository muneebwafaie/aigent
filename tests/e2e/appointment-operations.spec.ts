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

async function savedBookings(owner: Awaited<ReturnType<typeof prepare>>) {
  return owner.client.query(api.analytics.conversions, { businessId: owner.businessId, throughDay: Math.floor(Date.now() / 86_400_000), days: 1, workflow: 'appointments' });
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
    expect(await savedBookings(owner)).toMatchObject({ count: 1 });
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
    expect(await savedBookings(owner)).toMatchObject({ count: 1 });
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
    expect(await savedBookings(owner)).toMatchObject({ count: 1 });
    try { await visitor.goto(`http://localhost:3000${href}`); } catch { throw new Error('Private appointment navigation failed.'); }
    await containsText(visitor.locator('main'), 'Precision cut');
    await containsText(visitor.locator('main'), 'Attendance: Completed');
    const access = Object.fromEntries(new URLSearchParams(href!.split('#')[1]));
    const privateView = await anonymous.query(api.appointments.privateView, { businessId: access.businessId, appointmentId: access.appointmentId, token: access.token });
    expect(Object.keys(privateView!).some(key => /receipt|refund|note|recordedBy/i.test(key))).toBe(false);
    const terminalAccess = { businessId: access.businessId, appointmentId: access.appointmentId, token: access.token, expectedVersion: 1 };
    await expect(anonymous.mutation(api.appointmentChanges.cancel, terminalAccess).then(() => undefined)).rejects.toThrow(/Only a confirmed appointment/);
    await expect(anonymous.mutation(api.appointmentChanges.reschedule, { ...terminalAccess, startsAt: instant('12:00') }).then(() => undefined)).rejects.toThrow(/Completed or no-show/);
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

test('completed and no-show staff appointments retain buffers, policy and audit history through the exact protected end', async ({ page }) => {
  test.setTimeout(180_000);
  const owner = await prepare(page, 'attendance-staff.localhost');
  const settings = { businessId: owner.businessId, timeZone: 'Asia/Kolkata', capacity: 1, durationMinutes: 30,
    afterBufferMinutes: 10, startSpacingMinutes: 10, minimumNoticeMinutes: 0, horizonDays: 14, hours };
  await owner.client.mutation(api.appointments.saveSettings, { ...settings, model: 'staff' });
  const staffA = await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, name: 'Booked staff A', active: true, hours, serviceIds: [owner.serviceId] });
  const staffB = await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, name: 'Booked staff B', active: true, hours, serviceIds: [owner.serviceId] });
  const a = await owner.client.mutation(api.appointmentManual.book, { businessId: owner.businessId, serviceId: owner.serviceId, staffId: staffA,
    source: 'phone', localStartsAt: '2030-01-07T10:00', visitorName: 'Attended staff visitor' });
  const b = await owner.client.mutation(api.appointmentManual.book, { businessId: owner.businessId, serviceId: owner.serviceId, staffId: staffB,
    source: 'walk-in', localStartsAt: '2030-01-07T10:00' });
  await owner.client.mutation(api.appointmentChanges.ownerReschedule, { businessId: owner.businessId, appointmentId: a, expectedVersion: 0, startsAt: instant('10:10') });
  await owner.client.mutation(api.appointmentChanges.ownerReschedule, { businessId: owner.businessId, appointmentId: a, expectedVersion: 1, startsAt: instant('10:00') });
  await advance('2030-01-07T04:59:59Z'); // One second before the saved service end.
  const mark = (appointmentId: Id<'appointments'>, expectedVersion: number, outcome: 'completed' | 'no-show') => owner.client.mutation(api.appointmentAttendance.mark, { businessId: owner.businessId, appointmentId, expectedVersion, outcome });
  await expect(mark(a, 0, 'completed')).rejects.toThrow(/changed in another session/);
  await expect(mark(a, 2, 'completed')).rejects.toThrow(/at or after the booked service ends/);
  await expect(mark(b, 0, 'no-show')).rejects.toThrow(/at or after the booked service ends/);
  const recordA = page.getByRole('article', { name: 'Appointment for Attended staff visitor', exact: true });
  const recordB = page.getByRole('article', { name: 'Appointment for Unnamed visitor', exact: true });
  await recordB.getByRole('button', { name: 'Mark no-show', exact: true }).click();
  await containsText(recordB, 'Record attendance at or after the booked service ends.');
  await advance('2030-01-07T05:00:00Z');
  await recordA.getByRole('button', { name: 'Mark completed', exact: true }).click();
  await recordB.getByRole('button', { name: 'Mark no-show', exact: true }).click();
  await visible(recordA.getByText('Attendance: Completed', { exact: true }));
  await visible(recordB.getByText('Attendance: No-show', { exact: true }));
  await visible(recordA.getByText('Payment: Unpaid', { exact: true }));
  await visible(recordB.getByText('Payment: Unpaid', { exact: true }));
  expect(await mark(a, 2, 'completed')).toBe(a); expect(await mark(b, 0, 'no-show')).toBe(b);
  await expect(mark(a, 3, 'no-show')).rejects.toThrow(/Terminal outcomes cannot be changed/);
  await expect(owner.client.mutation(api.appointmentChanges.ownerCancel, { businessId: owner.businessId, appointmentId: b, expectedVersion: 1 })).rejects.toThrow(/Only a confirmed appointment/);
  await expect(owner.client.mutation(api.appointmentChanges.ownerReschedule, { businessId: owner.businessId, appointmentId: b, expectedVersion: 1, startsAt: instant('11:00') })).rejects.toThrow(/Completed or no-show/);
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  for (const staffId of [staffA, staffB, undefined]) {
    const available = await anonymous.query(api.appointments.availability, { ...owner.context, serviceId: owner.serviceId, staffId, date: '2030-01-07', currentMinute: instant('10:30') });
    expect(available).not.toContain(instant('10:30')); expect(available).toContain(instant('10:40'));
    await expect(anonymous.action(api.appointmentLinks.book, { ...owner.context, serviceId: owner.serviceId, staffId, startsAt: instant('10:30'), visitorName: 'Staff buffer contender', phone: '9876543210' }).then(() => undefined)).rejects.toThrow(/no longer available/);
    await expect(owner.client.mutation(api.appointmentManual.book, { businessId: owner.businessId, serviceId: owner.serviceId, staffId, source: 'walk-in', localStartsAt: '2030-01-07T10:30' })).rejects.toThrow(/no longer available/);
  }
  await expect(owner.client.mutation(api.appointments.saveSettings, { ...settings, model: 'capacity' })).rejects.toThrow(/model cannot change/);
  await owner.client.mutation(api.appointmentAvailability.addBreak, { businessId: owner.businessId, weekday: 1, open: 630, close: 640 });
  for (const appointmentId of [a, b]) expect(await owner.client.query(api.appointmentConflicts.inspect, { businessId: owner.businessId, appointmentId, currentMinute: instant('10:30') })).toMatchObject({ active: true, resourceConflict: true, bookingPolicy: { model: 'staff', staffHours: hours } });
  const review = await owner.client.query(api.appointmentConflicts.inspect, { businessId: owner.businessId, appointmentId: b, currentMinute: instant('10:30') });
  await owner.client.mutation(api.appointmentConflicts.acknowledge, { businessId: owner.businessId, appointmentId: b, reviewKey: review.reviewKey, note: 'Retain no-show buffer', keepCommitment: true });
  const history = await owner.client.query(api.appointmentConflicts.history, { businessId: owner.businessId, appointmentId: b, paginationOpts: { numItems: 20, cursor: null } });
  expect(history.page).toHaveLength(1);
  expect(history.page[0]).toMatchObject({ retainedInterval: { staffId: staffB, staffName: 'Booked staff B', protectedEndsAt: instant('10:40') } });
  for (const [staffId, name] of [[staffA, 'Renamed staff A'], [staffB, 'Renamed staff B']] as const) {
    await owner.client.mutation(api.appointmentStaff.save, { businessId: owner.businessId, staffId, name, active: false, hours, serviceIds: [owner.serviceId] });
  }
  await owner.client.mutation(api.appointmentPayments.recordReceipt, { businessId: owner.businessId, appointmentId: a, requestKey: 'staff-completed-receipt', amountPaise: 45001, method: 'upi', note: 'External completed collection' });
  await owner.client.mutation(api.appointmentPayments.recordReceipt, { businessId: owner.businessId, appointmentId: b, requestKey: 'staff-no-show-receipt', amountPaise: 45001, method: 'cash', note: 'External no-show collection' });
  expect((await owner.client.query(api.appointmentPayments.ownerView, { businessId: owner.businessId, appointmentId: a })).receipt).toMatchObject({ staffId: staffA, staffName: 'Booked staff A', source: 'phone' });
  expect((await owner.client.query(api.appointmentPayments.ownerView, { businessId: owner.businessId, appointmentId: b })).receipt).toMatchObject({ staffId: staffB, staffName: 'Booked staff B', source: 'walk-in' });
  await advance('2030-01-07T05:10:00Z');
  owner.client = await directClient(page);
  for (const appointmentId of [a, b]) expect(await owner.client.query(api.appointmentConflicts.inspect, { businessId: owner.businessId, appointmentId, currentMinute: instant('10:40') })).toMatchObject({ active: false, resourceConflict: false, bookingPolicy: { model: 'staff', staffHours: hours } });
  expect((await owner.client.query(api.appointmentConflicts.history, { businessId: owner.businessId, appointmentId: b, paginationOpts: { numItems: 20, cursor: null } })).page).toEqual(history.page);
  await owner.client.mutation(api.appointments.saveSettings, { ...settings, model: 'capacity' });
  expect(await mark(a, 2, 'completed')).toBe(a); expect(await mark(b, 0, 'no-show')).toBe(b);
  const rows = (await owner.client.query(api.appointments.ownerList, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page;
  expect(rows.find(row => row.appointmentId === a)).toMatchObject({ status: 'completed', changeVersion: 3, staffId: staffA, staffName: 'Booked staff A', source: 'phone', schedulingModel: 'staff', attendanceRecordedAt: instant('10:30'), startsAt: instant('10:00'), protectedEndsAt: instant('10:40'), pricePaise: 45001 });
  expect(rows.find(row => row.appointmentId === b)).toMatchObject({ status: 'no-show', changeVersion: 1, staffId: staffB, staffName: 'Booked staff B', source: 'walk-in', schedulingModel: 'staff', attendanceRecordedAt: instant('10:30'), startsAt: instant('10:00'), protectedEndsAt: instant('10:40'), pricePaise: 45001 });
  expect(rows.every(row => Boolean(row.attendanceRecordedBy))).toBe(true);
  await page.reload(); await visible(recordB.getByText('Attendance: No-show', { exact: true }));
});

test('owner cancellation releases time while collected money remains until an explicit external refund', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const owner = await prepare(page, 'attendance-cancellation.localhost');
  await page.setViewportSize({ width: 390, height: 844 });
  const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
  const access = await anonymous.action(api.appointmentLinks.book, { ...owner.context, serviceId: owner.serviceId, startsAt: instant('10:00'), visitorName: 'Cancelled paid visitor', phone: '9876543210' });
  const unpaidId = await owner.client.mutation(api.appointmentManual.book, { businessId: owner.businessId, serviceId: owner.serviceId, source: 'phone', localStartsAt: '2030-01-07T11:00', visitorName: 'Cancelled unpaid visitor' });
  const paid = page.getByRole('article', { name: 'Appointment for Cancelled paid visitor', exact: true });
  const unpaid = page.getByRole('article', { name: 'Appointment for Cancelled unpaid visitor', exact: true });
  await paid.getByLabel('Payment reference or note', { exact: true }).fill('Cancelled appointment cash collection');
  await paid.getByRole('button', { name: 'Record full external payment', exact: true }).click();
  await visible(paid.getByText('Payment: Paid', { exact: true }));
  await containsText(paid, 'Attendance: Confirmed');
  const original = await owner.client.query(api.appointmentPayments.ownerView, { businessId: owner.businessId, appointmentId: access.appointmentId });
  expect(await savedBookings(owner)).toMatchObject({ count: 1 });
  await paid.getByRole('button', { name: 'Cancel appointment as owner', exact: true }).click();
  await visible(paid.getByText('Attendance: Cancelled', { exact: true }));
  await visible(paid.getByText('Payment: Paid', { exact: true }));
  await containsText(paid, 'Refunded: ₹0.00');
  const afterCancel = await owner.client.query(api.appointmentPayments.ownerView, { businessId: owner.businessId, appointmentId: access.appointmentId });
  expect(afterCancel).toEqual(original);
  expect(await anonymous.query(api.appointments.availability, { ...owner.context, serviceId: owner.serviceId, date: '2030-01-07', currentMinute: now })).toContain(instant('10:00'));
  await unpaid.getByRole('button', { name: 'Cancel appointment as owner', exact: true }).click();
  await visible(unpaid.getByText('Attendance: Cancelled', { exact: true }));
  expect(await owner.client.query(api.appointmentPayments.ownerView, { businessId: owner.businessId, appointmentId: unpaidId })).toMatchObject({ receipt: null, refund: null, collectedPaise: 0, refundedPaise: 0, outstandingPaise: 0 });
  await expect(owner.client.mutation(api.appointmentAttendance.mark, { businessId: owner.businessId, appointmentId: unpaidId, expectedVersion: 1, outcome: 'completed' })).rejects.toThrow(/Only a confirmed appointment/);
  const visitorContext = await browser.newContext();
  try {
    const visitor = await visitorContext.newPage();
    const href = `/appointment#${new URLSearchParams({ businessId: owner.businessId, appointmentId: access.appointmentId, token: access.token })}`;
    try { await visitor.goto(`http://localhost:3000${href}`); } catch { throw new Error('Private cancelled appointment navigation failed.'); }
    await visible(visitor.getByRole('heading', { name: 'Appointment cancelled', exact: true }));
    await containsText(visitor.locator('main'), 'Attendance: Cancelled');
    expect(await visitor.getByText('Cancelled appointment cash collection', { exact: true }).count()).toBe(0);
    await paid.getByLabel('I approve this full refund and confirm the money was returned externally', { exact: true }).check();
    await paid.getByLabel('External refund method', { exact: true }).selectOption('upi');
    await paid.getByLabel('Refund reference or note', { exact: true }).fill('Explicit owner-approved cancellation return');
    await paid.getByRole('button', { name: 'Record approved full external refund', exact: true }).click();
    await visible(paid.getByText('Payment: Refunded', { exact: true }));
    await visible(paid.getByText('Attendance: Cancelled', { exact: true }));
    await owner.client.mutation(api.appointmentChanges.ownerCancel, { businessId: owner.businessId, appointmentId: access.appointmentId, expectedVersion: 0 });
    await anonymous.mutation(api.appointmentChanges.cancel, { businessId: owner.businessId, appointmentId: access.appointmentId, token: access.token, expectedVersion: 0 });
    const retry = { businessId: owner.businessId, appointmentId: access.appointmentId, requestKey: original.receipt!.requestKey, amountPaise: 45001, method: 'cash' as const, note: 'Cancelled appointment cash collection' };
    expect(await owner.client.mutation(api.appointmentPayments.recordReceipt, retry)).toBe(original.receipt!._id);
    expect(await savedBookings(owner)).toMatchObject({ count: 1 });
    const final = await owner.client.query(api.appointmentPayments.ownerView, { businessId: owner.businessId, appointmentId: access.appointmentId });
    expect(final).toMatchObject({ receipt: original.receipt, collectedPaise: 45001, refundedPaise: 45001, netPaise: 0, outstandingPaise: 0, refund: { ownerApproved: true, method: 'upi', source: 'website' } });
    expect((await owner.client.query(api.appointmentPayments.ownerLedger, { businessId: owner.businessId, paginationOpts: { numItems: 20, cursor: null } })).page).toHaveLength(2);
    await containsText(visitor.locator('main'), 'Attendance: Cancelled');
  } finally { await visitorContext.close(); }
});

test('attendance and money independently enforce active ownership, actual appointment and receipt scope even on exact retries', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const a = await prepare(page, 'attendance-auth-a.localhost');
  const contextB = await browser.newContext(); const outsiderContext = await browser.newContext();
  try {
    const pageB = await contextB.newPage(); const b = await prepare(pageB, 'attendance-auth-b.localhost', 'b');
    const outsider = await outsiderContext.newPage(); await signIn(outsider, 'outsider');
    a.client = await directClient(page); b.client = await directClient(pageB);
    const appointmentA = await a.client.mutation(api.appointmentManual.book, { businessId: a.businessId, serviceId: a.serviceId, source: 'phone', localStartsAt: '2030-01-07T10:00', visitorName: 'Private owner A visitor' });
    const appointmentB = await b.client.mutation(api.appointmentManual.book, { businessId: b.businessId, serviceId: b.serviceId, source: 'walk-in', localStartsAt: '2030-01-07T10:00' });
    const receiptA = { businessId: a.businessId, appointmentId: appointmentA, requestKey: 'same-receipt-key', amountPaise: 45001, method: 'cash' as const, note: 'Private A receipt' };
    const receiptB = { businessId: b.businessId, appointmentId: appointmentB, requestKey: 'same-receipt-key', amountPaise: 45001, method: 'upi' as const, note: 'Private B receipt' };
    const idA = await a.client.mutation(api.appointmentPayments.recordReceipt, receiptA);
    const idB = await b.client.mutation(api.appointmentPayments.recordReceipt, receiptB);
    const refundA = { businessId: a.businessId, appointmentId: appointmentA, receiptId: idA, requestKey: 'same-refund-key', amountPaise: 45001, method: 'other' as const, note: 'Private A refund', ownerApproved: true };
    const refundB = { businessId: b.businessId, appointmentId: appointmentB, receiptId: idB, requestKey: 'same-refund-key', amountPaise: 45001, method: 'cash' as const, note: 'Private B refund', ownerApproved: true };
    const refundedA = await a.client.mutation(api.appointmentPayments.recordRefund, refundA);
    await b.client.mutation(api.appointmentPayments.recordRefund, refundB);
    const anonymous = new ConvexHttpClient(process.env.CONVEX_E2E_URL!);
    const outsideClient = await directClient(outsider);
    async function denied(client: ConvexHttpClient, receipt: typeof receiptA | typeof receiptB, refund: typeof refundA | typeof refundB) {
      await expect(client.query(api.appointmentPayments.ownerView, { businessId: receipt.businessId, appointmentId: receipt.appointmentId })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.query(api.appointmentPayments.ownerLedger, { businessId: receipt.businessId, paginationOpts: { numItems: 20, cursor: null } })).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointmentPayments.recordReceipt, receipt)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointmentPayments.recordRefund, refund)).rejects.toThrow(/Sign in again|unavailable to your account/);
      await expect(client.mutation(api.appointmentAttendance.mark, { businessId: receipt.businessId, appointmentId: receipt.appointmentId, expectedVersion: 0, outcome: 'completed' })).rejects.toThrow(/Sign in again|unavailable to your account/);
    }
    await denied(a.client, receiptB, refundB); await denied(b.client, receiptA, refundA);
    await denied(anonymous, receiptA, refundA); await denied(outsideClient, receiptA, refundA);
    await expect(a.client.query(api.appointmentPayments.ownerView, { businessId: a.businessId, appointmentId: appointmentB })).rejects.toThrow(/unavailable in this business/);
    await expect(a.client.mutation(api.appointmentPayments.recordReceipt, { ...receiptA, appointmentId: appointmentB })).rejects.toThrow(/unavailable in this business/);
    await expect(a.client.mutation(api.appointmentPayments.recordRefund, { ...refundA, appointmentId: appointmentB })).rejects.toThrow(/unavailable in this business/);
    await expect(a.client.mutation(api.appointmentAttendance.mark, { businessId: a.businessId, appointmentId: appointmentB, expectedVersion: 0, outcome: 'completed' })).rejects.toThrow(/unavailable in this business/);
    await expect(a.client.mutation(api.appointmentPayments.recordRefund, { ...refundA, receiptId: idB })).rejects.toThrow(/Receipt unavailable for this appointment/);
    await expect(a.client.mutation(api.appointmentPayments.recordRefund, { ...refundA, receiptId: refundedA })).rejects.toThrow(/Receipt unavailable for this appointment/);
    for (const amountPaise of [45001.5, 0, -1, Number.MAX_SAFE_INTEGER + 1]) await expect(a.client.mutation(api.appointmentPayments.recordRefund, { ...refundA, amountPaise })).rejects.toThrow(/integer INR paise/);
    for (const note of ['x'.repeat(501)]) {
      await expect(a.client.mutation(api.appointmentPayments.recordReceipt, { ...receiptA, note })).rejects.toThrow(/note up to 500/);
      await expect(a.client.mutation(api.appointmentPayments.recordRefund, { ...refundA, note })).rejects.toThrow(/note up to 500/);
    }
    const freeService = await a.client.mutation(api.appointments.saveService, { businessId: a.businessId, details: { name: 'Free consultation', description: '', pricePaise: 0, durationMinutes: 30, afterBufferMinutes: 0 } });
    await a.client.mutation(api.appointments.publishService, { businessId: a.businessId, serviceId: freeService, publish: true });
    const free = await a.client.mutation(api.appointmentManual.book, { businessId: a.businessId, serviceId: freeService, source: 'walk-in', localStartsAt: '2030-01-07T11:00', visitorName: 'Free visitor' });
    await visible(page.getByRole('article', { name: 'Appointment for Free visitor', exact: true }).getByText('Payment: No payment due', { exact: true }));
    await expect(a.client.mutation(api.appointmentPayments.recordReceipt, { ...receiptA, appointmentId: free, requestKey: 'free-receipt-attempt', amountPaise: 0 })).rejects.toThrow(/Free services need no payment/);
    const ledgerA = await a.client.query(api.appointmentPayments.ownerLedger, { businessId: a.businessId, paginationOpts: { numItems: 20, cursor: null } });
    expect(ledgerA.page).toHaveLength(2); expect(ledgerA.page.every(row => row.businessId === a.businessId && row.note.startsWith('Private A'))).toBe(true);
    const catalog = await anonymous.query(api.appointments.catalog, { ...a.context, paginationOpts: { numItems: 20, cursor: null } });
    expect(JSON.stringify(catalog).includes('Private A')).toBe(false);
    const privateLink = await a.client.action(api.appointmentLinks.reissue, { businessId: a.businessId, appointmentId: appointmentA });
    await advance('2030-01-07T05:00:00Z');
    a.client = await directClient(page); b.client = await directClient(pageB);
    await a.client.mutation(api.appointmentAttendance.mark, { businessId: a.businessId, appointmentId: appointmentA, expectedVersion: 0, outcome: 'completed' });
    await b.client.mutation(api.appointmentAttendance.mark, { businessId: b.businessId, appointmentId: appointmentB, expectedVersion: 0, outcome: 'no-show' });
    expect(await a.client.mutation(api.appointmentPayments.recordReceipt, receiptA)).toBe(idA);
    expect(await a.client.mutation(api.appointmentPayments.recordRefund, refundA)).toBe(refundedA);
    await ownerAccess(a.identity, false);
    await denied(a.client, receiptA, refundA); // Existing exact receipt/refund and completed-outcome retries still reauthorize.
    await denied(b.client, receiptA, refundA);
    const privateView = await anonymous.query(api.appointments.privateView, { businessId: a.businessId, appointmentId: appointmentA, token: privateLink.token });
    expect(privateView?.status).toBe('completed');
    expect(Object.keys(privateView!).some(key => /receipt|refund|recordedBy|requestKey|note/i.test(key))).toBe(false);
    expect((await b.client.query(api.appointmentPayments.ownerLedger, { businessId: b.businessId, paginationOpts: { numItems: 20, cursor: null } })).page).toHaveLength(2);
  } finally { await contextB.close(); await outsiderContext.close(); }
});
