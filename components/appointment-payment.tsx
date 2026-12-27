'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@/convex/_generated/api';
import type { FunctionReturnType } from 'convex/server';
import type { Id } from '@/convex/_generated/dataModel';
import { appointmentTime } from './appointment-details';

const money = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
type Attempt = { requestKey: string; method: 'cash' | 'upi' | 'other'; note: string };
export function AppointmentPayment({ businessId, appointmentId }: { businessId: Id<'businesses'>; appointmentId: Id<'appointments'> }) {
  const payment = useQuery(api.appointmentPayments.ownerView, { businessId, appointmentId });
  const record = useMutation(api.appointmentPayments.recordReceipt);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!payment) return;
    const form = new FormData(event.currentTarget);
    const pending = attempt ?? { requestKey: crypto.randomUUID(), method: String(form.get('method')) as Attempt['method'], note: String(form.get('note')) };
    setAttempt(pending); setBusy(true); setMessage('');
    try { await record({ businessId, appointmentId, amountPaise: payment.pricePaise, ...pending }); setMessage('External payment recorded.'); }
    catch (error) { setMessage(error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to confirm payment recording. Retry the same details after checking your connection and owner access.'); }
    finally { setBusy(false); }
  }
  if (!payment) return <p>Loading payment record…</p>;
  return <section aria-label="External appointment payment"><h5>External payment</h5>
    <p>Payment: {payment.refund ? 'Refunded' : payment.receipt ? 'Paid' : payment.pricePaise ? 'Unpaid' : 'No payment due'}</p>
    <p>Collected: {money(payment.collectedPaise)}</p><p>Refunded: {money(payment.refundedPaise)}</p><p>Net collected: {money(payment.netPaise)}</p><p>Outstanding: {money(payment.outstandingPaise)}</p>
    <p>Record money already collected outside the platform. Payment and attendance are separate.</p>
    {payment.receipt ? <p>Receipt · {payment.receipt.method === 'upi' ? 'UPI' : payment.receipt.method} · {appointmentTime(payment.receipt.recordedAt, payment.timeZone)} · {payment.receipt.note}</p> : payment.pricePaise > 0 && <form onSubmit={submit}>
      <p>Full saved service price: {money(payment.pricePaise)}</p>
      <label htmlFor={`external-payment-${appointmentId}`}>External payment method</label><select id={`external-payment-${appointmentId}`} name="method" disabled={busy || !!attempt}><option value="cash">Cash</option><option value="upi">UPI</option><option value="other">Other</option></select>
      <label>Payment reference or note<input name="note" maxLength={500} disabled={busy || !!attempt} /></label>
      <button disabled={busy}>{attempt ? 'Retry same external payment' : 'Record full external payment'}</button>
    </form>}
    {payment.refund ? <p>Owner-approved refund · {payment.refund.method === 'upi' ? 'UPI' : payment.refund.method} · {appointmentTime(payment.refund.recordedAt, payment.timeZone)} · {payment.refund.note}</p> : payment.receipt && <ExternalRefund businessId={businessId} appointmentId={appointmentId} receipt={payment.receipt} />}<p role="status">{message}</p>
  </section>;
}

function ExternalRefund({ businessId, appointmentId, receipt }: { businessId: Id<'businesses'>; appointmentId: Id<'appointments'>;
  receipt: NonNullable<FunctionReturnType<typeof api.appointmentPayments.ownerView>['receipt']> }) {
  const record = useMutation(api.appointmentPayments.recordRefund);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    if (!attempt && !form.has('approved')) return;
    const pending = attempt ?? { requestKey: crypto.randomUUID(), method: String(form.get('method')) as Attempt['method'], note: String(form.get('note')) };
    setAttempt(pending); setBusy(true); setMessage('');
    try { await record({ businessId, appointmentId, receiptId: receipt._id, amountPaise: receipt.amountPaise, ownerApproved: true, ...pending }); }
    catch (error) { setMessage(error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to confirm refund recording. Retry the same approved details after checking your connection and owner access.'); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit}><h5>Record an external refund</h5><p>Cancellation never returns money. Return the full {money(receipt.amountPaise)} outside the platform, then explicitly approve and record it here. This records the return; it does not transfer money.</p>
    <label className="capability-choice"><input name="approved" type="checkbox" required disabled={busy || !!attempt} />I approve this full refund and confirm the money was returned externally</label>
    <label htmlFor={`external-refund-${appointmentId}`}>External refund method</label><select id={`external-refund-${appointmentId}`} name="method" disabled={busy || !!attempt}><option value="cash">Cash</option><option value="upi">UPI</option><option value="other">Other</option></select>
    <label>Refund reference or note<input name="note" maxLength={500} disabled={busy || !!attempt} /></label>
    <button disabled={busy}>{attempt ? 'Retry same approved external refund' : 'Record approved full external refund'}</button><p role="status">{message}</p>
  </form>;
}
