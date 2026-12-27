'use client';
import { useState, type FormEvent } from 'react';
import { useAction, useMutation, usePaginatedQuery, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { OrderDetails, orderLink } from './order-details';

function failure(error: unknown) { return error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to save. Check your connection and owner access, then try again.'; }
export function OrderOwnerPanel({ businessId, recordsOnly = false }: { businessId: Id<'businesses'>; recordsOnly?: boolean }) {
  const settings = useQuery(api.orders.getSettings, { businessId });
  const saveSettings = useMutation(api.orders.saveSettings);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); setMessage('');
    try { await saveSettings({ businessId, whatsappPhone: String(form.get('phone')), pickupInstructions: String(form.get('instructions')) }); setMessage('Pickup settings saved.'); }
    catch (error) { setMessage(failure(error)); } finally { setBusy(false); }
  }
  return <div id="order-management">{!recordsOnly && <section className="card" aria-label="Pickup request settings"><h2>Pickup request settings</h2><p>Set the retailer's WhatsApp destination explicitly, including country code. Visitors save requests first and choose whether to open WhatsApp. Changes apply to new requests.</p>
    {settings ? <form key={JSON.stringify([settings.whatsappPhone, settings.pickupInstructions])} onSubmit={save}><label>Retailer WhatsApp number<input name="phone" type="tel" placeholder="+919876543210" autoComplete="tel" defaultValue={settings.whatsappPhone} required maxLength={30} /></label>
      <label>Pickup instructions<textarea name="instructions" defaultValue={settings.pickupInstructions} required maxLength={1000} /></label><div className="actions"><button disabled={busy}>Save pickup settings</button></div></form> : <p>Loading pickup settings…</p>}
    <p role="status">{message}</p></section>}<OwnerOrders businessId={businessId} /></div>;
}
function OwnerOrders({ businessId }: { businessId: Id<'businesses'> }) {
  const orders = usePaginatedQuery(api.orders.ownerList, { businessId }, { initialNumItems: 20 });
  return <section className="card" aria-label="Order requests"><h2>Order requests</h2><p>Saved website requests appear here even if the shopper never sends the WhatsApp message. Pending requests reserve no stock. Accepting commits all requested units together after a current availability check. Reject a request with a reason shown to the shopper; requests do not expire automatically.</p>
    {orders.status === 'LoadingFirstPage' ? <p>Loading requests…</p> : !orders.results.length && <p>No order requests yet.</p>}
    {orders.results.map(order => <OwnerOrder key={order.orderId} businessId={businessId} order={order} />)}
    {orders.status === 'CanLoadMore' && <button onClick={() => orders.loadMore(20)}>Load more order requests</button>}</section>;
}
type OwnerOrderView = ReturnType<typeof usePaginatedQuery<typeof api.orders.ownerList>>['results'][number];
function OwnerOrder({ businessId, order }: { businessId: Id<'businesses'>; order: OwnerOrderView }) {
  const revoke = useMutation(api.orders.revokeLink), reissue = useAction(api.orderLinks.reissue);
  const accept = useMutation(api.orders.accept), reject = useMutation(api.orders.reject);
  const [reason, setReason] = useState('');
  const [link, setLink] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  async function decide(accepting: boolean) {
    setBusy(true); setMessage('');
    try {
      if (accepting) { await accept({ businessId, orderId: order.orderId }); setMessage('Request accepted. All requested units are committed.'); }
      else { await reject({ businessId, orderId: order.orderId, reason }); setMessage('Request rejected. No units were committed.'); }
    } catch (error) { setMessage(failure(error)); } finally { setBusy(false); }
  }
  async function manage(replace: boolean) {
    setBusy(true); setLink(''); setMessage('');
    try {
      if (replace) { const result = await reissue({ businessId, orderId: order.orderId }); setLink(orderLink(businessId, result.orderId, result.token)); setMessage('Replacement link ready. The previous link no longer works. Share this link yourself.'); }
      else { await revoke({ businessId, orderId: order.orderId }); setMessage('Private link revoked. The saved request remains visible here.'); }
    } catch (error) { setMessage(failure(error)); } finally { setBusy(false); }
  }
  return <article className="card" aria-label={`Order for ${order.shopperName}`}><OrderDetails order={order} />
    {order.acceptanceStatus === 'requested' && <><div className="actions"><button disabled={busy} onClick={() => void decide(true)}>Accept request</button></div>
      <form onSubmit={event => { event.preventDefault(); void decide(false); }}><label>Reason shown to shopper<textarea value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} disabled={busy} /></label>
        <button className="secondary" disabled={busy}>Reject request</button></form></>}
    <p>{order.hasPrivateLink ? 'Private viewing link active.' : 'Private viewing link revoked.'}</p>
    <div className="actions"><button className="secondary" disabled={busy || !order.hasPrivateLink} onClick={() => void manage(false)}>Revoke private link</button><button disabled={busy} onClick={() => void manage(true)}>Reissue private link</button></div>
    {link && <p><a href={link}>Replacement private order link</a></p>}<p role="status" aria-label="Order action result">{message}</p></article>;
}
