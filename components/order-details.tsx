import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
export type OrderView = NonNullable<FunctionReturnType<typeof api.orders.privateView>>;
export const money = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
export const paymentMethods = { cash: 'Cash', upi: 'UPI', other: 'Other' };
export const orderLink = (businessId: string, orderId: string, token: string) => `/order#${new URLSearchParams({ businessId, orderId, token })}`;
export const deliveryIsFinal = (order: OrderView) => !order.delivery || ['standard', 'agreed'].includes(order.delivery.status);
const deliveryLabels = { standard: 'standard fee', needs_quote: 'awaiting quote', quoted: 'awaiting agreement', agreed: 'agreed' };
export function whatsappHandoff(order: OrderView) {
  const text = [`${order.delivery ? 'Delivery' : 'Pickup'} request ${order.reference} for ${order.businessName}`, ...order.items.map(i => `${i.name} · ${i.size} · ${i.color} × ${i.quantity}: ${money(i.lineTotalPaise)}`),
    `${deliveryIsFinal(order) ? 'Total' : 'Provisional amount; quote agreement required'}: ${money(order.totalPaise)} (INR)`, `Shopper: ${order.shopperName} · ${order.phone}`,
    order.delivery ? `Delivery: ${order.delivery.address}, PIN ${order.delivery.pinCode}` : `Pickup: ${order.pickup.arrangement}`, order.delivery ? 'Saved request only; please confirm availability and delivery. Quote agreement is through the private link.' : 'Saved request only; please confirm availability and pickup.'].join('\n');
  return `https://wa.me/${order.whatsappPhone.slice(1)}?${new URLSearchParams({ text })}`;
}
export function OrderDetails({ order }: { order: OrderView }) {
  return <div className="order-details"><p>Reference: {order.reference}</p><dl><dt>Business</dt><dd>{order.businessName}</dd>
    <dt>Shopper</dt><dd>{order.shopperName}</dd><dt>Phone</dt><dd>{order.phone}</dd></dl>
    <ul>{order.items.map(item => <li key={item.variantId}>{item.name} · {item.size} · {item.color} × {item.quantity}<p>{money(item.unitPricePaise)} each · Line total {money(item.lineTotalPaise)}</p></li>)}</ul>
    <dl><dt>Subtotal</dt><dd>{money(order.subtotalPaise)}</dd>{!order.delivery && <><dt>Pickup fee</dt><dd>{money(order.pickupFeePaise)}</dd></>}<dt>{deliveryIsFinal(order) ? 'Final total (INR)' : 'Provisional total (INR)'}</dt><dd><output aria-label="Order total">{money(order.totalPaise)}</output></dd>
      {order.delivery ? <><dt>Delivery address</dt><dd>{order.delivery.address} · PIN {order.delivery.pinCode}</dd><dt>Delivery fee</dt><dd>{order.delivery.feePaise === undefined ? 'Awaiting quote' : money(order.delivery.feePaise)}</dd></>
        : <><dt>Pickup instructions</dt><dd>{order.pickup.instructions}</dd><dt>Preferred pickup arrangement</dt><dd>{order.pickup.arrangement}</dd></>}
      {order.businessContact && <><dt>Contact the business</dt><dd>{order.businessContact}</dd></>}</dl>
    <p>Source: {order.source} · Acceptance: {order.acceptanceStatus} · Fulfillment: {order.fulfillmentStatus} · Payment: {order.paymentStatus}</p>
    {order.delivery && <><p>Delivery: {deliveryLabels[order.delivery.status]}{order.cancellationStatus === 'confirmed' ? ' · Historical arrangement. This cancelled order cannot have further payment or delivery actions.' : !deliveryIsFinal(order) ? ' · Provisional amount only. Delivery approval and an agreed quote are required before payment or fulfillment.' : order.delivery.status === 'standard' ? ' · Standard fee saved. Delivery eligibility does not accept the order.' : ' · Shopper agreed the final fee and total through the private link.'}</p>
      {order.delivery.quoteReason && <p>Delivery quote: {order.delivery.quoteReason}</p>}
      {order.delivery.agreedAt && <p>Delivery agreed: <time dateTime={new Date(order.delivery.agreedAt).toISOString()}>{new Date(order.delivery.agreedAt).toLocaleString()}</time></p>}</>}
    <p>Cancellation: {order.cancellationStatus} · Return: {order.returnStatus} · Refund: {order.refundStatus}</p>{order.cancellationReason && <p>Cancellation requested: {order.cancellationReason}</p>}{order.cancellationResolution && <p>Cancellation resolution: {order.cancellationResolution}</p>}
    <dl><dt>Collected (INR)</dt><dd><span aria-label="Collected amount">{money(order.collectedPaise)}</span></dd><dt>Refunded (INR)</dt><dd><span aria-label="Refunded amount">{money(order.refundedPaise)}</span></dd><dt>Net collected (INR)</dt><dd><span aria-label="Net collected amount">{money(order.netCollectedPaise)}</span></dd><dt>Outstanding (INR)</dt><dd><span aria-label="Outstanding amount">{money(order.outstandingPaise)}</span></dd></dl>
    {order.acceptanceStatus === 'requested' && <p>Payment is not due before acceptance.</p>}
    {order.acceptanceStatus === 'rejected' && <p>No payment is due for this rejected request.</p>}
    {order.refunds.map((refund, i) => <p key={i}>External refund recorded: {money(refund.amountPaise)} · Refund method: {paymentMethods[refund.method]} · {new Date(refund.recordedAt).toLocaleString()}</p>)}
    {!order.refundsComplete && <p>Showing the latest 20 refunds; the total includes every recorded refund. Contact the retailer for earlier entries.</p>}
    {order.returnQuantities.filter(line => line.returnedQuantity > 0).map(line => { const item = order.items.find(item => item.variantId === line.variantId)!; return <p key={line.variantId}>{item.name} · {item.size} · {item.color}: returned {line.returnedQuantity}; sellable {line.sellableQuantity}; restocked {line.restockedQuantity}; unsellable disposed {line.unsellableDisposedQuantity}</p>; })}
    {order.receipt && <p>External payment recorded: {money(order.receipt.amountPaise)} · Method: {paymentMethods[order.receipt.method]} · <time dateTime={new Date(order.receipt.recordedAt).toISOString()}>{new Date(order.receipt.recordedAt).toLocaleString()}</time></p>}
    {order.cancellationStatus === 'confirmed' ? <p>This order is cancelled. Original acceptance, fulfillment and payment history is retained. Any money returned is recorded separately.</p> : order.acceptanceStatus === 'requested' ? <p>{order.delivery ? 'No stock is reserved. Wait for the retailer to accept and confirm delivery arrangements.' : 'No stock is reserved. Wait for the retailer to accept and confirm pickup.'}</p>
      : order.acceptanceStatus === 'accepted' ? order.fulfillmentStatus === 'fulfilled' ? <p>Your order has been fulfilled. Payment is shown separately.</p> : <p>{order.delivery ? 'Your request is accepted. The requested units are committed. Delivery approval and payment are shown separately.' : 'Your request is accepted. The requested units are committed. Arrange pickup with the retailer.'}</p>
      : <p>Your request was rejected. No units were committed. Reason: {order.rejectionReason}</p>}
    {order.acceptedAt && <p>Accepted: <time dateTime={new Date(order.acceptedAt).toISOString()}>{new Date(order.acceptedAt).toLocaleString()}</time></p>}
    {order.rejectedAt && <p>Rejected: <time dateTime={new Date(order.rejectedAt).toISOString()}>{new Date(order.rejectedAt).toLocaleString()}</time></p>}
    {order.fulfilledAt && <p>Fulfilled: <time dateTime={new Date(order.fulfilledAt).toISOString()}>{new Date(order.fulfilledAt).toLocaleString()}</time></p>}</div>;
}
