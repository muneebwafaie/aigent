'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAction, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { FunctionArgs } from 'convex/server';
import type { Id } from '@/convex/_generated/dataModel';
import { api } from '@/convex/_generated/api';
import { money, OrderDetails, orderLink, whatsappHandoff } from './order-details';

export type CartItem = { productId: Id<'products'>; variantId: Id<'productVariants'>; name: string; size: string; color: string; quantity: number; expectedUnitPricePaise: number; availableQuantity: number };
type Attempt = FunctionArgs<typeof api.orderLinks.submit>;
type Saved = { orderId: Id<'orders'>; token: string };
type Recovery = { token: string; attempt?: Attempt; saved?: Saved };
export function PickupCart({ businessId, hostname, items, setItems, instructions, onLockChange }: { businessId: Id<'businesses'>; hostname: string; items: CartItem[]; setItems: (items: CartItem[]) => void; instructions: string; onLockChange: (locked: boolean) => void }) {
  const prepare = useAction(api.orderLinks.prepare), submit = useAction(api.orderLinks.submit);
  const [recovery, setRecovery] = useState<Recovery | null>(null), [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const inFlight = useRef(false), storageKey = `pickup-request:${businessId}`;
  useEffect(() => {
    try { const raw = sessionStorage.getItem(storageKey); if (raw) { const stored = JSON.parse(raw); if (/^[a-f0-9]{64}$/.test(stored.token)) setRecovery(stored); } }
    catch { /* Storage is optional; the saveable fragment link still works. */ }
    setReady(true);
  }, [storageKey]);
  useEffect(() => { onLockChange(busy || !!recovery?.attempt || !!recovery?.saved); }, [busy, recovery, onLockChange]);
  function remember(value: Recovery | null) {
    setRecovery(value);
    try { if (value) sessionStorage.setItem(storageKey, JSON.stringify(value)); else sessionStorage.removeItem(storageKey); } catch { /* No logging of link secrets or shopper details. */ }
  }
  async function save(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (inFlight.current) return; inFlight.current = true; setBusy(true); setMessage('');
    try {
      const form = event ? new FormData(event.currentTarget) : null;
      const token = recovery?.token ?? await prepare({});
      const attempt = recovery?.attempt ?? { businessId, hostname, token, items: items.map(({ productId, variantId, quantity, expectedUnitPricePaise }) => ({ productId, variantId, quantity, expectedUnitPricePaise })),
        shopperName: String(form?.get('name') ?? ''), phone: String(form?.get('phone') ?? ''), pickupArrangement: String(form?.get('pickup') ?? '') };
      // Retain exactly this command and secret before the network write, for safe retries/reload.
      remember({ token, attempt });
      const result = await submit(attempt);
      remember({ token, saved: { orderId: result.orderId, token } }); setItems([]);
    } catch (error) { setMessage(error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to confirm the save. Retry this request; a successful save will not be duplicated.'); }
    finally { inFlight.current = false; setBusy(false); }
  }
  if (!ready) return <p>Loading pickup cart…</p>;
  if (recovery?.saved) return <SavedRequest businessId={businessId} saved={recovery.saved} startNew={() => remember(null)} />;
  return <section className="card pickup-cart" aria-label="Pickup cart"><h2>Pickup cart</h2><p>No stock is reserved by your cart or request. The retailer confirms availability and pickup separately.</p><p>{instructions}</p>
    {recovery?.attempt ? <><p>A save was started. Retry the same request to retrieve its result without duplicating it.</p><button disabled={busy} onClick={() => void save()}>Retry pickup request</button>
      <button className="secondary" disabled={busy} onClick={() => { remember({ token: recovery.token }); setMessage('Review your cart and details. If this request was already saved, changed details will be rejected; contact the retailer for its private link.'); }}>Review cart</button></> : <>
      {!items.length ? <p>Your cart is empty. Choose a variant and quantity above.</p> : <><ul>{items.map(item => <li key={item.variantId}>{item.name} · {item.size} · {item.color}
        <label>Quantity for {item.name} {item.size} {item.color}<input disabled={busy} type="number" min={1} max={Math.min(999, item.availableQuantity)} value={item.quantity} onChange={e => setItems(items.map(i => i.variantId === item.variantId ? { ...i, quantity: Number(e.target.value) } : i))} /></label>
        <p>{money(item.expectedUnitPricePaise)} each · {money(item.quantity * item.expectedUnitPricePaise)}</p><button className="secondary" disabled={busy} onClick={() => setItems(items.filter(i => i.variantId !== item.variantId))}>Remove {item.name} {item.size} {item.color}</button></li>)}</ul>
        <p>Cart total (INR): {money(items.reduce((sum, i) => sum + i.quantity * i.expectedUnitPricePaise, 0))} · Pickup fee: ₹0.00</p>
        <form onSubmit={save}><fieldset disabled={busy}><label>Your name<input name="name" autoComplete="name" required maxLength={120} /></label><label>Phone number<input name="phone" type="tel" autoComplete="tel" required maxLength={30} /></label>
          <label>Preferred pickup arrangement<textarea name="pickup" required maxLength={1000} placeholder="When would you like to collect? The retailer will confirm." /></label>
          <div className="actions"><button disabled={busy || items.some(i => !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > Math.min(999, i.availableQuantity))}>Save pickup request</button></div></fieldset></form></>}
    </>}<p role="status">{message}</p></section>;
}
function SavedRequest({ businessId, saved, startNew }: { businessId: Id<'businesses'>; saved: Saved; startNew: () => void }) {
  const order = useQuery(api.orders.privateView, { businessId, ...saved });
  if (order === undefined) return <p role="status">Loading your saved request…</p>;
  if (!order) return <section className="card pickup-cart"><h2>Saved request link unavailable</h2><p>The retailer may have revoked or replaced this link. Contact them for a replacement; the saved request remains with the retailer.</p><button onClick={startNew}>Start another request</button></section>;
  return <section className="card pickup-cart" aria-label="Pickup request confirmation"><h2>Pickup request saved</h2><OrderDetails order={order} />
    <p>Save your private management link. Anyone with the link can view this request and request cancellation. Keep it private; contact the retailer if you lose it or need other changes.</p>
    <div className="actions"><a href={orderLink(businessId, saved.orderId, saved.token)}>Save your private order link</a><a className="button" href={whatsappHandoff(order)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Continue to WhatsApp</a></div>
    <p>Your request is already saved. Opening WhatsApp prepares a message for you to send. It does not accept the request or record payment.</p><button className="secondary" onClick={startNew}>Start another request</button></section>;
}
