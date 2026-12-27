'use client';
import { useId, useState, type FormEvent } from 'react';
import { useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { money, paymentMethods, type OrderView } from './order-details';
type OwnerView = FunctionReturnType<typeof api.orders.ownerList>['page'][number];

function failure(error: unknown) { return error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to save. Check your connection and access, then retry the same action.'; }
export function PrivateOrderCancellation({ access, order }: { access: { businessId: string; orderId: string; token: string }; order: OrderView }) {
  const request = useMutation(api.orderAdjustments.requestCancellation);
  const [reason, setReason] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const [command, setCommand] = useState<FunctionArgs<typeof api.orderAdjustments.requestCancellation> | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault(); const args = command ?? { ...access, reason }; setCommand(args); setBusy(true); setMessage('');
    try { await request(args); setCommand(null); }
    catch (error) { setMessage(failure(error)); if (error instanceof ConvexError) setCommand(null); }
    finally { setBusy(false); }
  }
  if (order.cancellationStatus !== 'none' || order.acceptanceStatus === 'rejected') return null;
  return <section className="card order-receipt" aria-label="Request order cancellation"><h2>Request cancellation</h2><p>The retailer must review this request. Requesting cancellation does not release stock or return money. For merchandise returns, contact the retailer.</p>
    <form onSubmit={submit}><label>Cancellation reason<textarea value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} disabled={busy || !!command} /></label>
      <button disabled={busy}>{command ? 'Retry cancellation request' : 'Request cancellation'}</button></form><p role="status">{message}</p></section>;
}
export function OwnerOrderCancellation({ businessId, order }: { businessId: Id<'businesses'>; order: OrderView }) {
  const resolve = useMutation(api.orderAdjustments.resolveCancellation);
  const [reason, setReason] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const [command, setCommand] = useState<FunctionArgs<typeof api.orderAdjustments.resolveCancellation> | null>(null), [rejected, setRejected] = useState(false);
  async function decide(decision: 'confirm' | 'decline') {
    const args = command ?? { businessId, orderId: order.orderId, decision, reason, operationId: crypto.randomUUID() };
    setCommand(args); setBusy(true); setMessage('');
    try { await resolve(args); setCommand(null); setMessage('Cancellation review saved. Money returned is recorded separately.'); }
    catch (error) { setRejected(error instanceof ConvexError); setMessage(failure(error)); }
    finally { setBusy(false); }
  }
  if (order.cancellationStatus !== 'requested') return null;
  return <section className="card order-receipt" aria-label="Cancellation review"><h3>Review cancellation</h3><p>Confirming releases accepted units only before fulfillment. Fulfilled units need an approved merchandise return and explicit sellable restock. A cancellation never records a refund.</p>
    <form onSubmit={event => { event.preventDefault(); void decide('confirm'); }}><label>Cancellation resolution<textarea value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} disabled={busy || !!command} /></label>
      <div className="actions">{command ? <><button disabled={busy || rejected}>Retry cancellation review</button>{rejected && <button type="button" onClick={() => { setCommand(null); setRejected(false); }}>Review current cancellation</button>}</> : <><button disabled={busy}>Confirm cancellation</button><button className="secondary" type="button" disabled={busy || !reason.trim()} onClick={() => void decide('decline')}>Decline cancellation</button></>}</div></form>
    <p role="status">{message}</p></section>;
}

export function OwnerOrderReturn({ businessId, order }: { businessId: Id<'businesses'>; order: OwnerView }) {
  const approve = useMutation(api.orderAdjustments.approveReturn), restock = useMutation(api.orderAdjustments.restockReturn);
  const [reason, setReason] = useState(''), [sellable, setSellable] = useState(false), [note, setNote] = useState('');
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [rejected, setRejected] = useState(false);
  const [command, setCommand] = useState<{ kind: 'approve'; args: FunctionArgs<typeof api.orderAdjustments.approveReturn> } | { kind: 'restock'; args: FunctionArgs<typeof api.orderAdjustments.restockReturn> } | null>(null);
  async function save(event: FormEvent) {
    event.preventDefault();
    const args = command ?? (order.returnStatus === 'none' ? { kind: 'approve' as const, args: { businessId, orderId: order.orderId, reason, operationId: crypto.randomUUID() } }
      : { kind: 'restock' as const, args: { businessId, orderId: order.orderId, note, operationId: crypto.randomUUID() } });
    setCommand(args); setBusy(true); setMessage('');
    try { if (args.kind === 'approve') await approve(args.args); else await restock(args.args); setCommand(null); setMessage(args.kind === 'approve' ? 'Full merchandise return approved. Stock and money are unchanged.' : 'Sellable return restocked once. Money is unchanged.'); }
    catch (error) { setRejected(error instanceof ConvexError); setMessage(failure(error)); }
    finally { setBusy(false); }
  }
  if (order.fulfillmentStatus !== 'fulfilled') return null;
  return <section className="card order-receipt" aria-label="Merchandise return"><h3>Full merchandise return</h3><p>Manage every original line together. Return approval and money returned are separate. Restock only after inspecting and receiving every unit as sellable; partial returns are not supported.</p>
    {order.returnAudit && <><p>Approved: {new Date(order.returnAudit.approvedAt).toLocaleString()} · {order.returnAudit.reason}</p>{order.returnAudit.restock && <p>Restocked: {new Date(order.returnAudit.restock.restockedAt).toLocaleString()} · {order.returnAudit.restock.note}</p>}</>}
    {order.returnStatus !== 'restocked' && <form onSubmit={save}>
      <fieldset className="editor-fields" disabled={busy || !!command}>{order.returnStatus === 'none' ? <label>Full return reason<textarea value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} /></label>
        : <><label>Sellable return restock note<textarea value={note} onChange={event => setNote(event.target.value)} required maxLength={500} /></label><label className="capability-choice"><input type="checkbox" checked={sellable} onChange={event => setSellable(event.target.checked)} required />Every returned unit is sellable</label></>}</fieldset>
      <div className="actions"><button disabled={busy || (!!command && rejected)}>{command ? 'Retry return action' : order.returnStatus === 'none' ? 'Approve full merchandise return' : 'Restock full sellable return'}</button>
        {command && rejected && <button type="button" onClick={() => { setCommand(null); setRejected(false); }}>Review current return</button>}</div></form>}
    <p role="status">{message}</p></section>;
}

export function OwnerOrderRefund({ businessId, order }: { businessId: Id<'businesses'>; order: OwnerView }) {
  const id = useId(), approve = useMutation(api.orderAdjustments.approveRefund), record = useMutation(api.orderAdjustments.recordRefund);
  const [reason, setReason] = useState(''), [method, setMethod] = useState<'cash' | 'upi' | 'other'>('cash'), [reference, setReference] = useState(''), [note, setNote] = useState('');
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [rejected, setRejected] = useState(false);
  const [command, setCommand] = useState<{ kind: 'approve'; args: FunctionArgs<typeof api.orderAdjustments.approveRefund> } | { kind: 'record'; args: FunctionArgs<typeof api.orderAdjustments.recordRefund> } | null>(null);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!order.receipt || !order.receiptAudit) return;
    const args = command ?? (!order.refundApprovalAudit ? { kind: 'approve' as const, args: { businessId, orderId: order.orderId, receiptId: order.receiptAudit.receiptId, amountPaise: order.receipt.amountPaise, reason, operationId: crypto.randomUUID() } }
      : { kind: 'record' as const, args: { businessId, orderId: order.orderId, amountPaise: order.refundApprovalAudit.amountPaise, method, reference, note, operationId: crypto.randomUUID() } });
    setCommand(args); setBusy(true); setMessage('');
    try { if (args.kind === 'approve') await approve(args.args); else await record(args.args); setCommand(null); setMessage(args.kind === 'approve' ? 'Full external refund approved. No money returned has been recorded yet.' : 'Full external refund recorded. Stock and the original receipt are unchanged.'); }
    catch (error) { setRejected(error instanceof ConvexError); setMessage(failure(error)); }
    finally { setBusy(false); }
  }
  if (order.cancellationStatus !== 'confirmed' && order.returnStatus === 'none' && !order.refundApprovalAudit) return null;
  return <section className="card order-receipt" aria-label="External order refund"><h3>Full external refund</h3><p>Approval and recording are separate. Return money outside this platform, then record it here. Neither action releases or restocks units.</p>
    {!order.receiptAudit ? <p>No external receipt is recorded. There is no collected money to refund.</p> : order.refundAudit ? <><p>Refund record: <span className="record-reference">{order.refundAudit.refundId}</span></p>
      <p>Original receipt: <span className="record-reference">{order.refundAudit.receiptId}</span></p><p>Recorded by owner: <span className="record-reference">{order.refundAudit.actorId}</span></p>
      {order.refundAudit.reference && <p>Refund reference: {order.refundAudit.reference}</p>}{order.refundAudit.note && <p>Private refund note: {order.refundAudit.note}</p>}<p>This refund record and the original gross receipt are permanent.</p></>
      : <form onSubmit={save}><p>{order.refundApprovalAudit ? `Record ${money(order.refundApprovalAudit.amountPaise)} only after returning the full approved amount outside this platform.` : `Approve the full original receipt of ${money(order.receipt!.amountPaise)}. Partial refunds are not supported.`}</p>
        <fieldset className="editor-fields" disabled={busy || !!command}>{!order.refundApprovalAudit ? <label>Refund approval reason<textarea value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} /></label>
          : <><label htmlFor={`${id}-method`}>External refund method</label><select id={`${id}-method`} value={method} onChange={event => setMethod(event.target.value as typeof method)}>{Object.entries(paymentMethods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
            <label htmlFor={`${id}-reference`}>Refund reference</label><input id={`${id}-reference`} value={reference} onChange={event => setReference(event.target.value)} maxLength={120} />
            <label htmlFor={`${id}-note`}>Private refund note</label><textarea id={`${id}-note`} value={note} onChange={event => setNote(event.target.value)} maxLength={500} /></>}</fieldset>
        <div className="actions"><button disabled={busy || (!!command && rejected)}>{command ? 'Retry refund action' : !order.refundApprovalAudit ? 'Approve full external refund' : 'Record full external refund'}</button>
          {command && rejected && <button type="button" onClick={() => { setCommand(null); setRejected(false); }}>Review current refund</button>}</div></form>}
    {order.refundApprovalAudit && <p>Approved: {new Date(order.refundApprovalAudit.approvedAt).toLocaleString()} · {order.refundApprovalAudit.reason}</p>}
    <p role="status">{message}</p></section>;
}
