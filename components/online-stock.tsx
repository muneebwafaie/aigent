'use client';

import { useId, useState, type FormEvent } from 'react';
import { useMutation, usePaginatedQuery, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';

type Reference = { businessId: Id<'businesses'>; productId: Id<'products'>; variantId: Id<'productVariants'> };
const movementReasons = { sellable_return: 'Sellable merchandise return', cancellation_release: 'Cancellation release', accepted_sale: 'Accepted sale', fulfilled_sale: 'Fulfilled sale' };
const reasons = { opening: 'Opening allocation', restock: 'Restock', damage: 'Damage', correction: 'Correction' };

export function OnlineStock({ businessId, productId }: Omit<Reference, 'variantId'>) {
  const id = useId(), [variantId, setVariantId] = useState('');
  const { results, status, loadMore } = usePaginatedQuery(api.stock.variants, { businessId, productId }, { initialNumItems: 100 });
  const selected = results.find(v => v.id === variantId);
  return <section className="card online-stock" aria-label="Online stock allocation">
    <h2>Online stock allocation</h2>
    <p>Set aside and maintain units for website sales. Shop stock is outside Basic; unrecorded in-store sales do not change this allocation.</p>
    <label htmlFor={id}>Stock variant</label>
    <select id={id} value={selected ? variantId : ''} onChange={e => setVariantId(e.target.value)}>
      <option value="">Choose a saved variant</option>
      {results.map(v => <option key={v.id} value={v.id}>{v.size || 'No size'} · {v.color || 'No color'}{v.active ? '' : ' (removed)'}</option>)}
    </select>
    {status === 'CanLoadMore' && <button className="secondary" onClick={() => loadMore(100)}>More stock variants</button>}
    {status === 'Exhausted' && !results.length && <p>Save a variant before allocating stock.</p>}
    {selected && <VariantStock key={selected.id} businessId={businessId} productId={productId} variantId={selected.id} />}
  </section>;
}

export function VariantStock(reference: Reference) {
  const balance = useQuery(api.stock.get, reference);
  if (!balance) return <p>Loading online allocation…</p>;
  return <>
    <p>Allocated online: {balance.allocatedQuantity} · Committed to accepted orders: {balance.committedQuantity}</p>
    <p>Available online: {balance.availableQuantity}</p>
    <p>{balance.initialized ? 'Allocation is live for published variants. Product draft edits do not reset it.' : 'No opening allocation recorded. Available quantity is zero.'}</p>
    {balance.active ? <Adjustment reference={reference} balance={balance} /> : <p>This variant was removed. Its history is retained; add it to the draft before adjusting.</p>}
    <MovementHistory reference={reference} />
  </>;
}

function Adjustment({ reference, balance }: { reference: Reference; balance: FunctionReturnType<typeof api.stock.get> }) {
  const id = useId(), adjust = useMutation(api.stock.adjust);
  const [quantity, setQuantity] = useState(''), [note, setNote] = useState('');
  const [observedRevision, setObservedRevision] = useState<number | null>(null);
  const [request, setRequest] = useState<FunctionArgs<typeof api.stock.adjust> | null>(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [rejected, setRejected] = useState(false);
  const [reason, setReason] = useState<FunctionArgs<typeof api.stock.adjust>['reason']>(balance.initialized ? 'restock' : 'opening');
  const count = /^\d+$/.test(quantity) ? Number(quantity) : NaN;
  const allocationAfter = reason === 'restock' ? balance.allocatedQuantity + count : reason === 'damage' ? balance.allocatedQuantity - count : count;
  const previewValid = Number.isSafeInteger(count) && Number.isSafeInteger(allocationAfter) && allocationAfter >= balance.committedQuantity;
  const explanation = reason === 'opening' ? 'Opening allocation sets the total online allocation once. Enter zero if none is set aside.'
    : reason === 'restock' ? 'Restock adds this many units to the current online allocation.'
    : reason === 'damage' ? 'Damage removes this many units from the current online allocation.'
    : 'Correction sets the total online allocation, including committed units. It does not add stock. Explain the count in a reason note.';
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!/^\d+$/.test(quantity) || !Number.isSafeInteger(Number(quantity))) { setMessage('Enter a nonnegative whole quantity up to 9,007,199,254,740,991.'); return; }
    const args = request ?? { ...reference, reason, quantity: Number(quantity), note, operationId: crypto.randomUUID(), expectedRevision: observedRevision ?? balance.revision };
    setRequest(args); setBusy(true); setMessage('');
    try {
      await adjust(args); setReason('restock'); setRequest(null); setObservedRevision(null); setQuantity(''); setNote(''); setRejected(false); setMessage('Stock adjustment recorded.');
    } catch (error) {
      setRejected(error instanceof ConvexError);
      setMessage(error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to confirm the adjustment. Check your connection and owner access, then retry this adjustment.');
    } finally { setBusy(false); }
  }
  function touch() { if (observedRevision === null) setObservedRevision(balance.revision); setMessage(''); }
  return <form onSubmit={submit}>
    <fieldset className="editor-fields" disabled={busy || !!request}>
      <legend>Individual stock adjustment</legend>
      <label htmlFor={`${id}-reason`}>Adjustment reason</label>
      <select id={`${id}-reason`} value={reason} onChange={e => { touch(); setReason(e.target.value as typeof reason); }}>
        {Object.entries(reasons).filter(([key]) => balance.initialized ? key !== 'opening' : key === 'opening').map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <p>{explanation}</p>
      <p>Committed units stay protected. A correction cannot set allocation below {balance.committedQuantity}.</p>
      <label htmlFor={`${id}-quantity`}>Quantity</label><input id={`${id}-quantity`} inputMode="numeric" value={quantity} onChange={e => { touch(); setQuantity(e.target.value); }} required />
      <label htmlFor={`${id}-note`}>Reason note</label><textarea id={`${id}-note`} value={note} onChange={e => { touch(); setNote(e.target.value); }} maxLength={500} required={reason === 'correction'} />
    </fieldset>
    {previewValid && <p>After adjustment: available online {allocationAfter - balance.committedQuantity}</p>}
    <div className="actions"><button disabled={busy || (!!request && rejected)}>{request && !rejected ? 'Retry adjustment' : 'Record adjustment'}</button>
      {request && rejected && <button type="button" className="secondary" onClick={() => { setRequest(null); setObservedRevision(null); if (reason === 'opening' && balance.initialized) setReason('correction'); setRejected(false); setMessage('Current stock reviewed. Check the quantity before submitting again.'); }}>Review current stock</button>}
    </div>
    <p role="status">{message}</p>
  </form>;
}

function MovementHistory({ reference }: { reference: Reference }) {
  const { results, status, loadMore } = usePaginatedQuery(api.stock.history, reference, { initialNumItems: 20 });
  return <><h3>Stock movement history</h3><p>Newest first. Times use your device timezone.</p>
    <ol aria-label="Stock movement history">{results.map(m => <li key={m.id}>
      <strong>{({ ...reasons, ...movementReasons })[m.reason]}</strong> · <time dateTime={new Date(m.occurredAt).toISOString()}>{new Date(m.occurredAt).toLocaleString()}</time>
      <p>Quantity {m.quantity} · Allocation {m.allocatedBefore} → {m.allocatedAfter} · Committed {m.committedBefore} → {m.committedAfter} · Available {m.availableQuantity}</p>
      {m.note && <p>{m.note}</p>}
    </li>)}</ol>
    {status === 'Exhausted' && !results.length && <p>No stock movements yet.</p>}
    {status === 'CanLoadMore' && <button className="secondary" onClick={() => loadMore(20)}>Older stock movements</button>}
  </>;
}
