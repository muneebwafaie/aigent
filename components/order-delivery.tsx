'use client';
import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQuery, usePaginatedQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import type { FunctionArgs } from 'convex/server';
import { money, type OrderView } from './order-details';

function failure(error: unknown) { return error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to save delivery details. Check your connection and access, then try again.'; }
export function DeliverySettings({ businessId }: { businessId: Id<'businesses'> }) {
  const settings = useQuery(api.delivery.getSettings, { businessId }), save = useMutation(api.delivery.saveSettings);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget), amount = String(form.get('fee'));
    if (!/^\d+(\.\d{1,2})?$/.test(amount)) { setMessage('Enter an INR fee with at most two decimal places.'); return; }
    setBusy(true); setMessage('');
    try { await save({ businessId, enabled: form.has('enabled'), pinCodes: String(form.get('pins')).split(/[\s,]+/).filter(Boolean), feePaise: Math.round(Number(amount) * 100) }); setMessage('Delivery settings saved.'); }
    catch (error) { setMessage(failure(error)); } finally { setBusy(false); }
  }
  return <section className="card delivery-settings" aria-label="Delivery settings"><h2>Delivery settings</h2><p>You arrange delivery. List exact six-digit Indian PIN codes for the standard fee. Other PIN codes can request a quote. Changes apply to new requests; pickup remains available.</p>
    {settings ? <form key={JSON.stringify(settings)} onSubmit={submit}><fieldset disabled={busy}>
      <label><input name="enabled" type="checkbox" defaultChecked={settings.enabled} />Offer retailer-arranged delivery</label>
      <label>Covered PIN codes<textarea name="pins" defaultValue={settings.pinCodes.join(', ')} maxLength={799} placeholder="560001, 560002" /></label>
      <p>Separate up to 100 PIN codes with commas or spaces. An empty list means every delivery requires a quote. A PIN match does not validate the address.</p>
      <label>Standard delivery fee (INR)<input name="fee" type="number" min="0" max="1000000" step="0.01" required defaultValue={(settings.feePaise / 100).toFixed(2)} /></label>
      <button>Save delivery settings</button></fieldset></form> : <p>Loading delivery settings…</p>}<p role="status">{message}</p></section>;
}

export function OwnerDeliveryQuote({ businessId, order }: { businessId: Id<'businesses'>; order: OrderView }) {
  const id = useId();
  const offer = useMutation(api.delivery.offerQuote);
  const [command, setCommand] = useState<FunctionArgs<typeof api.delivery.offerQuote> | null>(null);
  const [busy, setBusy] = useState(false), [rejected, setRejected] = useState(false), [message, setMessage] = useState('');
  const history = usePaginatedQuery(api.delivery.history, { businessId, orderId: order.orderId }, { initialNumItems: 10 });
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget), amount = String(form.get('fee'));
    if (!command && !/^\d+(\.\d{1,2})?$/.test(amount)) { setMessage('Enter an INR fee with at most two decimal places.'); return; }
    const args = command ?? { businessId, orderId: order.orderId, expectedQuoteId: order.delivery?.quoteId ?? null,
      feePaise: Math.round(Number(amount) * 100), reason: String(form.get('reason')), operationId: crypto.randomUUID() };
    setCommand(args); setBusy(true); setMessage('');
    try { await offer(args); setCommand(null); setRejected(false); setMessage('Delivery approved and quote offered. Shopper agreement is still required before payment or fulfillment.'); }
    catch (error) { setRejected(error instanceof ConvexError); setMessage(failure(error)); } finally { setBusy(false); }
  }
  const canOffer = order.delivery && ['needs_quote', 'quoted'].includes(order.delivery.status) && order.cancellationStatus !== 'confirmed' && order.acceptanceStatus !== 'rejected' && order.fulfillmentStatus === 'unfulfilled' && order.paymentStatus === 'unpaid';
  return <section className="order-delivery" aria-label="Delivery approval and quote"><h3>Delivery approval and quote</h3>
    {canOffer && <form key={order.delivery?.quoteId ?? 'initial'} onSubmit={submit}><p>Explicitly approve this address and offer the full delivery fee. The shopper must agree through their private link. This does not accept the order or commit stock.</p>
      <fieldset disabled={busy || !!command}><label>Quoted delivery fee (INR)<input name="fee" type="number" min="0" max="1000000" step="0.01" required defaultValue={order.delivery?.feePaise === undefined ? '' : (order.delivery.feePaise / 100).toFixed(2)} /></label>
        <label htmlFor={`${id}-reason`}>Delivery quote explanation</label><textarea id={`${id}-reason`} name="reason" required maxLength={500} defaultValue={order.delivery?.quoteReason ?? ''} /></fieldset>
      <div className="actions"><button disabled={busy || (!!command && rejected)}>{command ? 'Retry delivery quote' : 'Approve delivery and offer quote'}</button>
        {command && rejected && <button type="button" className="secondary" onClick={() => { setCommand(null); setRejected(false); setMessage('Review the current quote before offering another.'); }}>Review current delivery quote</button>}</div></form>}
    {!!history.results.length && <><h4>Delivery quote history</h4><ul>{history.results.map(quote => <li key={quote.quoteId}>Delivery {money(quote.feePaise)} · Total {money(quote.totalPaise)} · {quote.reason}
      <p>Offered {new Date(quote.quotedAt).toLocaleString()} · Owner: <span className="record-reference">{quote.quotedBy}</span></p>
      <p>{quote.agreedAt ? `Agreed through private link ${new Date(quote.agreedAt).toLocaleString()}` : 'Not agreed'}</p></li>)}</ul></>}
    {history.status === 'CanLoadMore' && <button className="secondary" onClick={() => history.loadMore(10)}>More delivery quotes</button>}
    <p role="status" aria-label="Delivery quote result">{message}</p></section>;
}

export function ShopperDeliveryAgreement({ access, order }: { access: { businessId: string; orderId: string; token: string }; order: OrderView }) {
  const agree = useMutation(api.delivery.agree), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const delivery = order.delivery;
  if (delivery?.status !== 'quoted' || !delivery.quoteId || order.cancellationStatus === 'confirmed' || order.acceptanceStatus === 'rejected') return null;
  const quoteId = delivery.quoteId;
  async function submit() {
    setBusy(true); setMessage('');
    try { await agree({ ...access, quoteId }); setMessage('Delivery quote agreed. Order acceptance and payment remain separate.'); }
    catch (error) { setMessage(failure(error)); } finally { setBusy(false); }
  }
  return <section className="card" aria-label="Agree delivery quote"><h2>Review delivery quote</h2><p>{delivery.quoteReason}</p>
    <p>By agreeing, you approve the delivery fee of {money(delivery.feePaise!)} and full order total of {money(order.totalPaise)}. This records agreement only; it sends no money or message.</p>
    <button disabled={busy} onClick={() => void submit()}>Agree to delivery quote</button><p role="status">{message}</p></section>;
}
