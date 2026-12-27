'use client';
import { useId, useState, type FormEvent } from 'react';
import { useMutation, usePaginatedQuery } from 'convex/react';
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
  const approve = useMutation(api.orderAdjustments.approveReturn), restock = useMutation(api.orderAdjustments.restockReturn), dispose = useMutation(api.orderAdjustments.disposeUnsellableReturn);
  const [mode, setMode] = useState<'approve' | 'restock' | 'unsellable'>(order.returnStatus === 'none' ? 'approve' : 'restock');
  const [selective, setSelective] = useState(false), [reason, setReason] = useState(''), [sellable, setSellable] = useState(false), [note, setNote] = useState('');
  const [quantities, setQuantities] = useState<Record<string, { quantity: number; sellableQuantity: number }>>({});
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [rejected, setRejected] = useState(false), [history, setHistory] = useState(false);
  type Command = { kind: 'approve'; args: FunctionArgs<typeof api.orderAdjustments.approveReturn> } | { kind: 'restock'; args: FunctionArgs<typeof api.orderAdjustments.restockReturn> } | { kind: 'unsellable'; args: FunctionArgs<typeof api.orderAdjustments.disposeUnsellableReturn> };
  const [command, setCommand] = useState<Command | null>(null);
  function changeMode(value: typeof mode) { if (value === 'approve' && order.returnQuantities.some(line => line.returnedQuantity > 0)) setSelective(true); setMode(value); setQuantities({}); setSellable(false); setMessage(''); }
  async function save(event: FormEvent) {
    event.preventDefault();
    const selected = order.items.flatMap(item => { const value = quantities[item.variantId]; return value?.quantity ? [{ variantId: item.variantId, ...value }] : []; });
    const args: Command = command ?? (mode === 'approve' ? { kind: 'approve', args: { businessId, orderId: order.orderId, reason, operationId: crypto.randomUUID(), ...(selective ? { lines: selected } : {}) } }
      : { kind: mode, args: { businessId, orderId: order.orderId, note, operationId: crypto.randomUUID(), ...(selective ? { lines: selected.map(({ variantId, quantity }) => ({ variantId, quantity })) } : {}) } });
    setCommand(args); setBusy(true); setMessage('');
    try {
      if (args.kind === 'approve') await approve(args.args); else if (args.kind === 'restock') await restock(args.args); else await dispose(args.args);
      setCommand(null); setQuantities({});
      setMessage(args.kind === 'approve' ? 'Merchandise return approved. Stock and money are unchanged.' : args.kind === 'restock' ? 'Selected sellable return restocked once. Money is unchanged.' : 'Unsellable return disposition recorded. Stock and money are unchanged.');
      if (args.kind === 'approve') setMode('restock');
    } catch (error) { setRejected(error instanceof ConvexError); setMessage(failure(error)); }
    finally { setBusy(false); }
  }
  if (order.fulfillmentStatus !== 'fulfilled') return null;
  const returned = order.returnQuantities;
  const unreturned = order.items.some(item => item.quantity > (returned.find(line => line.variantId === item.variantId)?.returnedQuantity ?? 0));
  const pendingSellable = returned.some(line => line.sellableQuantity > line.restockedQuantity), pendingUnsellable = returned.some(line => line.returnedQuantity - line.sellableQuantity > line.unsellableDisposedQuantity);
  const canAct = mode === 'approve' ? unreturned : mode === 'restock' ? pendingSellable : pendingUnsellable;
  return <section className="card order-receipt" aria-label="Merchandise return"><h3>Merchandise return</h3><p>Record only merchandise received back, using the saved order lines. Mark sellable quantities separately. Approval, restocking and unsellable disposition do not record money returned.</p>
    {order.returnAudit && <p>First approval: {new Date(order.returnAudit.approvedAt).toLocaleString()} · {order.returnAudit.reason}</p>}
    <div className="actions">{unreturned && <button type="button" disabled={busy || !!command} onClick={() => changeMode('approve')}>Record returned quantities</button>}{pendingSellable && <button type="button" disabled={busy || !!command} onClick={() => changeMode('restock')}>Restock received sellable units</button>}{pendingUnsellable && <button type="button" disabled={busy || !!command} onClick={() => changeMode('unsellable')}>Dispose unsellable returned units</button>}</div>
    {canAct && <form onSubmit={save}>
      <fieldset className="editor-fields" disabled={busy || !!command}>
        <label className="capability-choice"><input type="checkbox" checked={selective} onChange={event => setSelective(event.target.checked)} />Choose quantities by saved line</label>
        {selective && order.items.map(item => {
          const returned = order.returnQuantities.find(line => line.variantId === item.variantId)!;
          const maximum = mode === 'approve' ? item.quantity - returned.returnedQuantity : mode === 'restock' ? returned.sellableQuantity - returned.restockedQuantity : returned.returnedQuantity - returned.sellableQuantity - returned.unsellableDisposedQuantity;
          if (!maximum) return null;
          const value = quantities[item.variantId] ?? { quantity: 0, sellableQuantity: 0 };
          return <div key={item.variantId}><p>{item.name} · {item.size} · {item.color} · Remaining {maximum}</p><label>{mode === 'approve' ? 'Returned' : mode === 'restock' ? 'Restock' : 'Unsellable disposition'} quantity · {item.size} · {item.color}<input type="number" min={0} max={maximum} step={1} value={value.quantity} onChange={event => setQuantities({ ...quantities, [item.variantId]: { quantity: Number(event.target.value), sellableQuantity: Math.min(value.sellableQuantity, Number(event.target.value)) } })} /></label>
            {mode === 'approve' && <label>Sellable returned quantity · {item.size} · {item.color}<input type="number" min={0} max={value.quantity} step={1} value={value.sellableQuantity} onChange={event => setQuantities({ ...quantities, [item.variantId]: { ...value, sellableQuantity: Number(event.target.value) } })} /></label>}{mode === 'approve' && <p>Unsellable: {value.quantity - value.sellableQuantity}. Close these units with a separate unsellable disposition.</p>}</div>;
        })}
        {mode === 'approve' ? <label>{selective ? 'Return reason' : 'Full return reason'}<textarea aria-label={selective ? 'Return reason' : 'Full return reason'} value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} /></label>
          : <><label>{mode === 'restock' ? 'Sellable return restock note' : 'Unsellable disposition note'}<textarea aria-label={mode === 'restock' ? 'Sellable return restock note' : 'Unsellable disposition note'} value={note} onChange={event => setNote(event.target.value)} required maxLength={500} /></label>{mode === 'restock' && !selective && <label className="capability-choice"><input type="checkbox" checked={sellable} onChange={event => setSellable(event.target.checked)} required />{returned.some(line => line.returnedQuantity > line.sellableQuantity) ? 'All units selected for restock were received sellable' : 'Every returned unit is sellable'}</label>}{mode === 'unsellable' && <p>Records actual unsellable returned units as disposed. No units will be added to online allocation.</p>}</>}
      </fieldset>
      <div className="actions"><button disabled={busy || (!!command && rejected)}>{command ? 'Retry return action' : mode === 'approve' ? selective ? 'Approve selected merchandise return' : 'Approve full merchandise return' : mode === 'restock' ? selective ? 'Restock selected sellable units' : 'Restock full sellable return' : 'Record unsellable disposition'}</button>
        {command && rejected && <button type="button" onClick={() => { setCommand(null); setRejected(false); }}>Review current return</button>}</div></form>}
    {(pendingSellable || pendingUnsellable) && <ReturnClassification businessId={businessId} order={order} />}
    <button type="button" className="secondary" onClick={() => setHistory(value => !value)}>Return and disposition history</button>
    {history && <ReturnHistory businessId={businessId} orderId={order.orderId} />}
    <p role="status">{message}</p></section>;
}
function ReturnClassification({ businessId, order }: { businessId: Id<'businesses'>; order: OwnerView }) {
  const classify = useMutation(api.orderAdjustments.classifyReturn);
  const [values, setValues] = useState<Record<string, number>>({}), [note, setNote] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const [command, setCommand] = useState<FunctionArgs<typeof api.orderAdjustments.classifyReturn> | null>(null);
  const pending = order.returnQuantities.filter(line => line.returnedQuantity > line.restockedQuantity + line.unsellableDisposedQuantity);
  return <details><summary>Review sellable classification</summary><p>Inspect received returns. Already restocked or disposed units retain their outcomes. Classification alone changes neither allocation nor money.</p><form onSubmit={async event => {
    event.preventDefault();
    const args = command ?? { businessId, orderId: order.orderId, note, operationId: crypto.randomUUID(), lines: pending.map(line => ({ variantId: line.variantId, sellableQuantity: values[line.variantId] ?? line.sellableQuantity })) };
    setCommand(args); setBusy(true); setMessage('');
    try { await classify(args); setCommand(null); setValues({}); setMessage('Return classification recorded. Stock and money are unchanged.'); }
    catch (error) { setMessage(failure(error)); }
    finally { setBusy(false); }
  }}><fieldset className="editor-fields" disabled={busy || !!command}>{pending.map(line => { const item = order.items.find(item => item.variantId === line.variantId)!; return <label key={line.variantId}>Inspected sellable quantity · {item.size} · {item.color}<input type="number" min={line.restockedQuantity} max={line.returnedQuantity - line.unsellableDisposedQuantity} step={1} value={values[line.variantId] ?? line.sellableQuantity} onChange={event => setValues({ ...values, [line.variantId]: Number(event.target.value) })} /></label>; })}<label>Classification reason<textarea aria-label="Classification reason" value={note} onChange={event => setNote(event.target.value)} required maxLength={500} /></label></fieldset><div className="actions"><button disabled={busy}>{command ? 'Retry return classification' : 'Record inspected classification'}</button>{command && !busy && <button type="button" onClick={() => setCommand(null)}>Review current classification</button>}</div><p role="status">{message}</p></form></details>;
}
function ReturnHistory({ businessId, orderId }: { businessId: Id<'businesses'>; orderId: Id<'orders'> }) {
  const history = usePaginatedQuery(api.orderAdjustments.returnHistory, { businessId, orderId }, { initialNumItems: 20 });
  return <div aria-label="Return action history">{history.results.map(row => <article key={row._id}><p>{row.kind} · {new Date(row.at).toLocaleString()} · {row.reason}</p>{row.lines.map(line => <p key={line.variantId}>Variant {line.variantId}: quantity {line.quantity}; sellable {line.sellableQuantity}</p>)}<p>Owner: {row.actorId} · Operation: {row.operationId}</p></article>)}{history.status === 'CanLoadMore' && <button onClick={() => history.loadMore(20)}>Load more return actions</button>}</div>;
}

export function OwnerOrderRefund({ businessId, order }: { businessId: Id<'businesses'>; order: OwnerView }) {
  const id = useId(), approve = useMutation(api.orderAdjustments.approveRefund), record = useMutation(api.orderAdjustments.recordRefund);
  const approvals = usePaginatedQuery(api.orderAdjustments.refundApprovalHistory, { businessId, orderId: order.orderId }, { initialNumItems: 20 });
  const [selected, setSelected] = useState<string | null>(null), [newApproval, setNewApproval] = useState(false), [amount, setAmount] = useState<string | null>(null);
  const [reason, setReason] = useState(''), [method, setMethod] = useState<'cash' | 'upi' | 'other'>('cash'), [reference, setReference] = useState(''), [note, setNote] = useState('');
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [rejected, setRejected] = useState(false), [history, setHistory] = useState(false);
  const [command, setCommand] = useState<{ kind: 'approve'; args: FunctionArgs<typeof api.orderAdjustments.approveRefund> } | { kind: 'record'; args: FunctionArgs<typeof api.orderAdjustments.recordRefund> } | null>(null);
  const pending = approvals.results.filter(row => !row.recorded);
  const current = newApproval ? null : pending.find(row => row.operationId === selected) ?? order.refundApprovalAudit ?? pending[0] ?? null;
  const available = current?.remainingPaise ?? order.refundablePaise;
  const amountPaise = amount !== null ? Math.round(Number(amount) * 100) : available;
  const full = amountPaise === order.receipt?.amountPaise;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!order.receipt || !order.receiptAudit) return;
    if (!command && !/^\d+(\.\d{1,2})?$/.test(amount ?? (available / 100).toFixed(2))) { setMessage('Enter an INR refund amount with at most two decimal places.'); return; }
    const args = command ?? (!current ? { kind: 'approve' as const, args: { businessId, orderId: order.orderId, receiptId: order.receiptAudit.receiptId, ...(order.moneyReviewVersion ? { reviewVersion: order.moneyReviewVersion } : {}), amountPaise, reason, operationId: crypto.randomUUID() } }
      : { kind: 'record' as const, args: { businessId, orderId: order.orderId, approvalOperationId: current.operationId, amountPaise, method, reference, note, operationId: crypto.randomUUID() } });
    setCommand(args); setBusy(true); setMessage('');
    try {
      if (args.kind === 'approve') await approve(args.args); else await record(args.args);
      setCommand(null); setNewApproval(false); setSelected(args.kind === 'approve' ? args.args.operationId : null); setAmount(null);
      setMessage(args.kind === 'approve' ? 'External refund approved. No money returned has been recorded yet.' : 'External refund recorded. Stock and the original receipt are unchanged.');
    } catch (error) { setRejected(error instanceof ConvexError); setMessage(failure(error)); }
    finally { setBusy(false); }
  }
  if (order.cancellationStatus !== 'confirmed' && order.returnStatus === 'none' && !order.refundApprovalAudit) return null;
  return <section className="card order-receipt" aria-label="External order refund"><h3>External refund</h3><p>Approve the actual amount, return money outside this platform, then record each actual transfer up to its remaining approval here. Every refund and approval is permanent. Neither action releases or restocks units.</p>
    {!order.receiptAudit ? <p>No external receipt is recorded. There is no collected money to refund.</p> : <>
      <p>Original receipt: <span className="record-reference">{order.receiptAudit.receiptId}</span> · Gross {money(order.collectedPaise)} · Refunded {money(order.refundedPaise)}</p>
      <OwnerMoneyReview key={order.moneyReviewVersion} businessId={businessId} order={order} />
      <p>Available for a further approval: {money(order.refundablePaise)} · Approved but unrecorded: {money(order.pendingRefundPaise)}</p>
      {pending.length > 0 && <label>Approved refund to record<select value={current?.operationId ?? ''} disabled={busy || !!command} onChange={event => { setSelected(event.target.value); setNewApproval(false); setAmount(null); }}><option value="">Select an approval</option>{pending.map(row => <option key={row._id} value={row.operationId}>{money(row.remainingPaise)} remaining of {money(row.amountPaise)} · {row.reason}</option>)}</select></label>}
      {approvals.status === 'CanLoadMore' && <button type="button" onClick={() => approvals.loadMore(20)}>Load more refund approvals</button>}
      {current && order.refundablePaise > 0 && <button type="button" disabled={busy || !!command} onClick={() => { setNewApproval(true); setAmount(null); }}>Approve another refund amount</button>}
      {(current || order.refundablePaise > 0) && <form onSubmit={save}><p>{current ? `Approved up to ${money(current.amountPaise)}; ${money(current.remainingPaise)} remains. Record only the actual transfer returned outside the platform.` : 'Choose the actual amount to return, up to the remaining refundable receipt amount.'}</p>
        <fieldset className="editor-fields" disabled={busy || !!command}>{!current ? <><label>Refund amount (INR)<input type="number" min="0.01" max={(order.refundablePaise / 100).toFixed(2)} step="0.01" value={amount ?? (order.refundablePaise / 100).toFixed(2)} onChange={event => setAmount(event.target.value)} required /></label><label>Refund approval reason<textarea aria-label="Refund approval reason" value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} /></label></>
          : <><label>Approved refund amount to record (INR)<input aria-label="Approved refund amount to record (INR)" type="number" min="0.01" max={(current.remainingPaise / 100).toFixed(2)} step="0.01" value={amount ?? (current.remainingPaise / 100).toFixed(2)} onChange={event => setAmount(event.target.value)} required /></label><label htmlFor={`${id}-method`}>External refund method</label><select id={`${id}-method`} value={method} onChange={event => setMethod(event.target.value as typeof method)}>{Object.entries(paymentMethods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
            <label htmlFor={`${id}-reference`}>Refund reference</label><input id={`${id}-reference`} value={reference} onChange={event => setReference(event.target.value)} maxLength={120} />
            <label htmlFor={`${id}-note`}>Private refund note</label><textarea id={`${id}-note`} value={note} onChange={event => setNote(event.target.value)} maxLength={500} /></>}</fieldset>
        <div className="actions"><button disabled={busy || (!!command && rejected)}>{command ? 'Retry refund action' : !current ? full ? 'Approve full external refund' : 'Approve external refund' : full ? 'Record full external refund' : 'Record external refund'}</button>
          {command && rejected && <button type="button" onClick={() => { setCommand(null); setRejected(false); }}>Review current refund</button>}</div></form>}
      {current && <p>Approved: {new Date(current.approvedAt).toLocaleString()} · {current.reason}</p>}
      {order.refundAudit && <><p>Refund record: <span className="record-reference">{order.refundAudit.refundId}</span></p><p>Recorded by owner: <span className="record-reference">{order.refundAudit.actorId}</span></p>{order.refundAudit.reference && <p>Refund reference: {order.refundAudit.reference}</p>}{order.refundAudit.note && <p>Private refund note: {order.refundAudit.note}</p>}<p>This refund record and the original gross receipt are permanent.</p></>}
      <button type="button" className="secondary" onClick={() => setHistory(value => !value)}>Refund ledger</button>{history && <RefundHistory businessId={businessId} orderId={order.orderId} />}
    </>}
    <p role="status">{message}</p></section>;
}
function RefundHistory({ businessId, orderId }: { businessId: Id<'businesses'>; orderId: Id<'orders'> }) {
  const history = usePaginatedQuery(api.orderAdjustments.orderRefundHistory, { businessId, orderId }, { initialNumItems: 20 });
  return <div aria-label="Immutable refund ledger">{history.results.map(row => <article key={row._id}><p>{money(row.amountPaise)} · {paymentMethods[row.method]} · {new Date(row.recordedAt).toLocaleString()}</p><p>{row.reference} · {row.note}</p><p>Approved up to {money(row.approvedAmountPaise ?? row.amountPaise)} by {row.approvedBy}: {row.approvalReason}</p><p>Owner {row.actorId} · Operation {row.operationId}</p></article>)}{history.status === 'CanLoadMore' && <button onClick={() => history.loadMore(20)}>Load more refunds</button>}</div>;
}

function OwnerMoneyReview({ businessId, order }: { businessId: Id<'businesses'>; order: OwnerView }) {
  const complete = useMutation(api.orderAdjustments.completeMoneyReview);
  const [reason, setReason] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [rejected, setRejected] = useState(false), [history, setHistory] = useState(false);
  const [command, setCommand] = useState<FunctionArgs<typeof api.orderAdjustments.completeMoneyReview> | null>(null);
  return <section aria-label="Money review"><h4>Money review</h4>
    {order.moneyReviewOpen ? <><p>Review the received quantities and any cancellation separately from merchandise disposition. A refund is not automatic. Approve the amount to return below, or explicitly keep the remaining payment with a reason. Existing approved transfers still need recording.</p>
      <form onSubmit={async event => {
        event.preventDefault();
        if (!order.receiptAudit || !order.moneyReviewVersion) return;
        const args = command ?? { businessId, orderId: order.orderId, receiptId: order.receiptAudit.receiptId, reviewVersion: order.moneyReviewVersion, reason, operationId: crypto.randomUUID() };
        setCommand(args); setBusy(true); setMessage('');
        try { await complete(args); setCommand(null); setReason(''); setMessage('Money review recorded. No money movement or stock change was recorded.'); }
        catch (error) { setRejected(error instanceof ConvexError); setMessage(failure(error)); }
        finally { setBusy(false); }
      }}><fieldset className="editor-fields" disabled={busy || !!command}><label>Money review reason<textarea aria-label="Money review reason" value={reason} onChange={event => setReason(event.target.value)} maxLength={500} required /></label></fieldset>
        <div className="actions"><button disabled={busy || (!!command && rejected)}>{command ? 'Retry money review decision' : 'Complete review with no further refund'}</button>{command && rejected && <button type="button" onClick={() => { setCommand(null); setRejected(false); }}>Review current money decision</button>}</div></form></>
      : <p>Money review is complete for the received quantities and cancellation. Later received quantities require a new review. Any approved transfer remains separate work until recorded.</p>}
    {order.moneyReviewAudit && <p>Last financial decision: {order.moneyReviewAudit.outcome === 'no_further_refund' ? 'No further refund' : `Refund approved: ${money(order.moneyReviewAudit.approvedAmountPaise ?? 0)}`} · {new Date(order.moneyReviewAudit.at).toLocaleString()}{order.moneyReviewAudit.version !== order.moneyReviewVersion ? ' · Earlier received quantities' : ''}</p>}
    <p aria-live="polite">{message}</p><button type="button" className="secondary" onClick={() => setHistory(value => !value)}>Money review history</button>
    {history && <MoneyReviewHistory businessId={businessId} orderId={order.orderId} />}</section>;
}
function MoneyReviewHistory({ businessId, orderId }: { businessId: Id<'businesses'>; orderId: Id<'orders'> }) {
  const history = usePaginatedQuery(api.orderAdjustments.moneyReviewHistory, { businessId, orderId }, { initialNumItems: 20 });
  return <div aria-label="Money decision audit">{history.results.map(row => <article key={row._id}><p>{row.outcome === 'no_further_refund' ? 'No further refund' : `Refund approved: ${money(row.approvedAmountPaise ?? 0)}`} · {new Date(row.at).toLocaleString()}</p><p>{row.reason}</p><p>Owner: <span className="record-reference">{row.actorId}</span> · Operation: <span className="record-reference">{row.operationId}</span></p></article>)}{history.status === 'CanLoadMore' && <button type="button" onClick={() => history.loadMore(20)}>Load more money reviews</button>}</div>;
}
