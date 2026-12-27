import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
export type OrderView = NonNullable<FunctionReturnType<typeof api.orders.privateView>>;
export const money = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
export const paymentMethods = { cash: 'Cash', upi: 'UPI', other: 'Other' };
export const orderLink = (businessId: string, orderId: string, token: string) => `/order#${new URLSearchParams({ businessId, orderId, token })}`;
export function whatsappHandoff(order: OrderView) {
  const text = [`Pickup request ${order.reference} for ${order.businessName}`, ...order.items.map(i => `${i.name} · ${i.size} · ${i.color} × ${i.quantity}: ${money(i.lineTotalPaise)}`),
    `Total: ${money(order.totalPaise)} (INR)`, `Shopper: ${order.shopperName} · ${order.phone}`, `Pickup: ${order.pickup.arrangement}`, 'Saved request only; please confirm availability and pickup.'].join('\n');
  return `https://wa.me/${order.whatsappPhone.slice(1)}?${new URLSearchParams({ text })}`;
}
export function OrderDetails({ order }: { order: OrderView }) {
  return <div className="order-details"><p>Reference: {order.reference}</p><dl><dt>Business</dt><dd>{order.businessName}</dd>
    <dt>Shopper</dt><dd>{order.shopperName}</dd><dt>Phone</dt><dd>{order.phone}</dd></dl>
    <ul>{order.items.map(item => <li key={item.variantId}>{item.name} · {item.size} · {item.color} × {item.quantity}<p>{money(item.unitPricePaise)} each · Line total {money(item.lineTotalPaise)}</p></li>)}</ul>
    <dl><dt>Subtotal</dt><dd>{money(order.subtotalPaise)}</dd><dt>Pickup fee</dt><dd>{money(order.pickupFeePaise)}</dd><dt>Total (INR)</dt><dd><output aria-label="Order total">{money(order.totalPaise)}</output></dd>
      <dt>Pickup instructions</dt><dd>{order.pickup.instructions}</dd><dt>Preferred pickup arrangement</dt><dd>{order.pickup.arrangement}</dd>
      {order.businessContact && <><dt>Contact the business</dt><dd>{order.businessContact}</dd></>}</dl>
    <p>Source: {order.source} · Acceptance: {order.acceptanceStatus} · Fulfillment: {order.fulfillmentStatus} · Payment: {order.paymentStatus}</p>
    <dl><dt>Collected (INR)</dt><dd><span aria-label="Collected amount">{money(order.collectedPaise)}</span></dd><dt>Outstanding (INR)</dt><dd><span aria-label="Outstanding amount">{money(order.outstandingPaise)}</span></dd></dl>
    {order.acceptanceStatus === 'requested' && <p>Payment is not due before acceptance.</p>}
    {order.acceptanceStatus === 'rejected' && <p>No payment is due for this rejected request.</p>}
    {order.receipt && <p>External payment recorded: {money(order.receipt.amountPaise)} · Method: {paymentMethods[order.receipt.method]} · <time dateTime={new Date(order.receipt.recordedAt).toISOString()}>{new Date(order.receipt.recordedAt).toLocaleString()}</time></p>}
    {order.acceptanceStatus === 'requested' ? <p>No stock is reserved. Wait for the retailer to accept and confirm pickup.</p>
      : order.acceptanceStatus === 'accepted' ? order.fulfillmentStatus === 'fulfilled' ? <p>Your order has been fulfilled. Payment is shown separately.</p> : <p>Your request is accepted. The requested units are committed. Arrange pickup with the retailer.</p>
      : <p>Your request was rejected. No units were committed. Reason: {order.rejectionReason}</p>}
    {order.acceptedAt && <p>Accepted: <time dateTime={new Date(order.acceptedAt).toISOString()}>{new Date(order.acceptedAt).toLocaleString()}</time></p>}
    {order.rejectedAt && <p>Rejected: <time dateTime={new Date(order.rejectedAt).toISOString()}>{new Date(order.rejectedAt).toLocaleString()}</time></p>}
    {order.fulfilledAt && <p>Fulfilled: <time dateTime={new Date(order.fulfilledAt).toISOString()}>{new Date(order.fulfilledAt).toLocaleString()}</time></p>}</div>;
}
