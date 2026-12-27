import { ConvexError, v } from 'convex/values';
import { query } from './_generated/server';
import { ownedStockVariant, onlineBalance, balanceDetails, type StockReference } from './lib/onlineStock';
import type { Id } from './_generated/dataModel';
import { requireOwner } from './lib/access';
import { capabilitySetup } from './lib/capabilitySetup';
import { reviewFor } from './appointmentConflicts';
import { day, hasProtectedCommitment } from './lib/appointmentRules';
import { noCapabilities } from './lib/capabilities';

export type AttentionItem = { id: string; kind: 'order' | 'appointment' | 'inquiry' | 'stock'; title: string; reasons: string[]; href: string; at: number };
export type ActivityEvent = { id: string; kind: AttentionItem['kind']; title: string; event: string; source: 'website' | 'phone' | 'walk-in' | 'owner'; at: number; href: string };
export const snapshot = query({
  args: { businessId: v.id('businesses'), currentMinute: v.number() },
  handler: async (ctx, { businessId, currentMinute }) => {
    await requireOwner(ctx, businessId);
    if (!Number.isSafeInteger(currentMinute)) throw new ConvexError('Use a valid current minute.');
    let complete = true;
    const bounded = <T>(rows: T[]) => { if (rows.length > 50) complete = false; return rows.slice(0, 50); };
    const setup = await capabilitySetup(ctx, businessId);
    const enabled = setup?.published ?? setup?.draft ?? noCapabilities;
    const rows = await ctx.db.query('inquirySubmissions').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').take(51);
    const attention: AttentionItem[] = [], events: ActivityEvent[] = [];
    const orders = await ctx.db.query('orders').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').take(51);
    const orderCache = new Map(orders.map(order => [order._id, order]));
    async function eventOrder(orderId: Id<'orders'>) {
      const order = orderCache.get(orderId) ?? await ctx.db.get('orders', orderId);
      if (!order || order.businessId !== businessId) throw new ConvexError('Activity order unavailable in this business.');
      orderCache.set(orderId, order);
      return order;
    }
    const stockWork = new Map<string, AttentionItem>();
    const stockCache = new Map<string, Awaited<ReturnType<typeof inspectedStock>>>();
    async function inspectedStock(reference: StockReference) {
      const { product, variant, active } = await ownedStockVariant(ctx, reference);
      return { product, variant, active, ...balanceDetails(await onlineBalance(ctx, reference)) };
    }
    async function inspectStock(reference: StockReference) {
      const key = `${reference.productId}/${reference.variantId}`;
      const existing = stockCache.get(key);
      if (existing) return existing;
      if (stockCache.size >= 50) { complete = false; return null; }
      const stock = await inspectedStock(reference); stockCache.set(key, stock); return stock;
    }
    function stockIssue(stock: Awaited<ReturnType<typeof inspectedStock>>, reason: string, at: number) {
      const id = `stock-${stock.variant._id}`, existing = stockWork.get(id);
      if (existing) { if (!existing.reasons.includes(reason)) existing.reasons.push(reason); return; }
      stockWork.set(id, { id, kind: 'stock', title: `${stock.product.published?.name ?? stock.product.draft.name} · ${stock.variant.size} · ${stock.variant.color}`,
        reasons: [reason], href: `/dashboard/${businessId}/products/${stock.product._id}/stock/${stock.variant._id}`, at });
    }
    for (const order of bounded(orders)) {
      const href = `/dashboard/${businessId}/orders/${order._id}`, title = `Order P-${order._id}`;
      const reasons: string[] = [];
      if (order.acceptanceStatus === 'requested' && order.cancellationStatus !== 'confirmed') {
        reasons.push('Decide pending request');
        for (const item of order.items) {
          const stock = await inspectStock({ businessId, productId: item.productId, variantId: item.variantId });
          if (stock && stock.availableQuantity < item.quantity) stockIssue(stock, 'Insufficient online allocation for a pending request', order.submittedAt);
        }
      }
      if (order.acceptanceStatus !== 'rejected' && order.cancellationStatus !== 'confirmed') {
        if (order.delivery?.status === 'needs_quote') reasons.push('Offer outside-coverage delivery quote');
        if (order.delivery?.status === 'quoted') reasons.push('Await shopper agreement to delivery quote');
      }
      if (order.cancellationStatus === 'requested') reasons.push('Review cancellation request');
      if (order.returnApproval && !order.returnRestock) reasons.push('Review approved return; restock only received sellable units');
      const receipt = await ctx.db.query('orderReceipts').withIndex('by_order', q => q.eq('orderId', order._id)).unique();
      const refund = await ctx.db.query('orderRefunds').withIndex('by_order', q => q.eq('orderId', order._id)).unique();
      if ((receipt && receipt.businessId !== businessId) || (refund && refund.businessId !== businessId)) throw new ConvexError('Activity money unavailable in this business.');
      if (receipt && !refund && (order.cancellationStatus === 'confirmed' || order.returnApproval || order.refundApproval)) reasons.push(order.refundApproval ? 'Record approved external refund' : 'Review full external refund');
      if (reasons.length) attention.push({ id: `order-${order._id}`, kind: 'order', title, reasons, href, at: order.submittedAt });
      const event = (suffix: string, label: string, at: number | undefined) => {
        if (at !== undefined) events.push({ id: `order-${order._id}-${suffix}`, kind: 'order', title, event: label, source: order.source, at, href });
      };
      event('requested', 'Order requested', order.submittedAt);
      event('accepted', 'Request accepted', order.acceptedAt);
      event('rejected', 'Request rejected', order.rejectedAt);
      event('fulfilled', 'Order fulfilled', order.fulfilledAt);
      event('cancellation-requested', 'Cancellation requested', order.cancellationRequestedAt);
      event('cancellation-resolved', order.cancellationStatus === 'confirmed' ? 'Cancellation confirmed' : 'Cancellation declined', order.cancellationResolvedAt);
      event('return-approved', 'Merchandise return approved', order.returnApproval?.approvedAt);
      event('return-restocked', 'Sellable return restocked', order.returnRestock?.restockedAt);
      event('refund-approved', 'External refund approved', order.refundApproval?.approvedAt);
    }
    const receipts = await ctx.db.query('orderReceipts').withIndex('by_business_recorded', q => q.eq('businessId', businessId)).order('desc').take(51);
    const refunds = await ctx.db.query('orderRefunds').withIndex('by_business_recorded', q => q.eq('businessId', businessId)).order('desc').take(51);
    for (const [records, label] of [[bounded(receipts), 'External order receipt recorded'], [bounded(refunds), 'External order refund recorded']] as const) {
      for (const row of records) {
        const order = await eventOrder(row.orderId);
        events.push({ id: `order-money-${row._id}`, kind: 'order', title: `Order P-${order._id}`, event: label, source: order.source, at: row.recordedAt, href: `/dashboard/${businessId}/orders/${order._id}` });
      }
    }
    const quotes = await ctx.db.query('orderDeliveryQuotes').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').take(51);
    const agreements = await ctx.db.query('orderDeliveryAgreements').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').take(51);
    for (const row of bounded(quotes)) {
      const order = await eventOrder(row.orderId);
      events.push({ id: `quote-${row._id}`, kind: 'order', title: `Order P-${order._id}`, event: 'Delivery quote offered', source: order.source, at: row.quotedAt, href: `/dashboard/${businessId}/orders/${order._id}` });
    }
    for (const row of bounded(agreements)) {
      const order = await eventOrder(row.orderId), quote = await ctx.db.get('orderDeliveryQuotes', row.quoteId);
      if (!quote || quote.businessId !== businessId || quote.orderId !== order._id) throw new ConvexError('Activity quote unavailable in this business.');
      events.push({ id: `agreement-${row._id}`, kind: 'order', title: `Order P-${order._id}`, event: 'Delivery quote agreed', source: order.source, at: row.agreedAt, href: `/dashboard/${businessId}/orders/${order._id}` });
    }
    // History uses native creation order. Active conflict candidates instead start
    // at the earliest potentially protected interval (the shared 24-hour bound).
    const bookings = await ctx.db.query('appointments').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').take(51);
    const candidates = await ctx.db.query('appointments').withIndex('by_business_start', q => q.eq('businessId', businessId).gte('startsAt', currentMinute - day)).take(51);
    const bookingCache = new Map(bookings.map(booking => [booking._id, booking]));
    const appointmentWork = new Map<string, AttentionItem>();
    const bookingHref = (id: Id<'appointments'>) => `/dashboard/${businessId}/appointments/${id}`;
    async function eventBooking(id: Id<'appointments'>) {
      const booking = bookingCache.get(id) ?? await ctx.db.get('appointments', id);
      if (!booking || booking.businessId !== businessId) throw new ConvexError('Activity appointment unavailable in this business.');
      bookingCache.set(id, booking);
      return booking;
    }
    for (const booking of bounded(bookings)) {
      const href = bookingHref(booking._id), title = booking.serviceName;
      const event = (suffix: string, label: string, at: number | undefined) => {
        if (at !== undefined) events.push({ id: `appointment-${booking._id}-${suffix}`, kind: 'appointment', title, event: label, source: booking.source, at, href });
      };
      event('confirmed', 'Appointment confirmed', booking.confirmedAt);
      event('cancelled', 'Appointment cancelled', booking.cancelledAt);
      event('attendance', booking.status === 'no-show' ? 'Appointment marked no-show' : 'Appointment completed', booking.attendanceRecordedAt);
      if (booking.status === 'cancelled') {
        const receipt = await ctx.db.query('appointmentMoney').withIndex('by_appointment_kind', q => q.eq('appointmentId', booking._id).eq('kind', 'receipt')).unique();
        const refund = await ctx.db.query('appointmentMoney').withIndex('by_appointment_kind', q => q.eq('appointmentId', booking._id).eq('kind', 'refund')).unique();
        if ((receipt && receipt.businessId !== businessId) || (refund && refund.businessId !== businessId)) throw new ConvexError('Activity money unavailable in this business.');
        if (receipt && !refund) appointmentWork.set(booking._id, { id: `appointment-${booking._id}`, kind: 'appointment', title, reasons: ['Review cancelled appointment external refund'], href, at: booking.cancelledAt ?? booking.confirmedAt });
      }
    }
    const active = bounded(candidates).filter(booking => hasProtectedCommitment(booking, currentMinute));
    if (active.length > 20) complete = false;
    for (const booking of active.slice(0, 20)) {
      const review = await reviewFor(ctx, businessId, booking._id, currentMinute);
      if (review.active && (review.resourceConflict || (review.issues.length && !review.acknowledged))) {
        appointmentWork.set(booking._id, { id: `appointment-${booking._id}`, kind: 'appointment', title: booking.serviceName,
          reasons: [review.resourceConflict ? 'Resolve appointment resource conflict' : 'Review booked appointment terms'], href: bookingHref(booking._id), at: booking.startsAt });
      }
    }
    attention.push(...appointmentWork.values());
    const appointmentMoney = await ctx.db.query('appointmentMoney').withIndex('by_business_recorded', q => q.eq('businessId', businessId)).order('desc').take(51);
    for (const row of bounded(appointmentMoney)) {
      const booking = await eventBooking(row.appointmentId);
      events.push({ id: `appointment-money-${row._id}`, kind: 'appointment', title: booking.serviceName, event: row.kind === 'receipt' ? 'External appointment receipt recorded' : 'External appointment refund recorded', source: booking.source, at: row.recordedAt, href: bookingHref(booking._id) });
    }
    const reviews = await ctx.db.query('appointmentConflictReviews').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').take(51);
    for (const row of bounded(reviews)) {
      const booking = await eventBooking(row.appointmentId);
      events.push({ id: `appointment-review-${row._id}`, kind: 'appointment', title: booking.serviceName, event: 'Appointment configuration acknowledged', source: booking.source, at: row.acknowledgedAt, href: bookingHref(booking._id) });
    }
    const moves = await ctx.db.query('appointmentReschedules').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').take(51);
    for (const row of bounded(moves)) {
      const booking = await eventBooking(row.appointmentId);
      events.push({ id: `appointment-move-${row._id}`, kind: 'appointment', title: booking.serviceName, event: 'Appointment rescheduled', source: booking.source, at: row.changedAt, href: bookingHref(booking._id) });
    }
    const products = enabled.commerce ? await ctx.db.query('products').withIndex('by_business_published', q => q.eq('businessId', businessId).eq('isPublished', true)).order('desc').take(51) : [];
    for (const product of bounded(products)) {
      for (const variant of product.published?.variants ?? []) {
        const stock = await inspectStock({ businessId, productId: product._id, variantId: variant.id });
        if (stock && stock.availableQuantity === 0) stockIssue(stock, 'No available online allocation', product.updatedAt);
      }
    }
    attention.push(...stockWork.values());
    const movements = await ctx.db.query('onlineStockMovements').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').take(51);
    const movementLabels = { opening: 'Online stock opening', restock: 'Online stock restock', damage: 'Online stock damage', correction: 'Online stock correction', accepted_sale: 'Stock committed to accepted order', fulfilled_sale: 'Stock consumed by fulfillment', cancellation_release: 'Stock commitment released by cancellation', sellable_return: 'Sellable returned stock added' };
    for (const row of bounded(movements)) {
      const { product, variant } = await ownedStockVariant(ctx, row);
      const order = row.orderId ? await eventOrder(row.orderId) : null;
      events.push({ id: `stock-${row._id}`, kind: 'stock', title: `${product.published?.name ?? product.draft.name} · ${variant.size} · ${variant.color}`,
        event: movementLabels[row.reason], source: order?.source ?? 'owner', at: row._creationTime, href: `/dashboard/${businessId}/products/${product._id}/stock/${variant._id}` });
    }
    for (const item of bounded(rows)) {
      const form = await ctx.db.get('inquiryForms', item.formId);
      if (!form || form.businessId !== businessId) throw new ConvexError('Activity inquiry unavailable in this business.');
      const href = `/dashboard/${businessId}/forms/${item.formId}/submissions/${item._id}`;
      if (item.reviewedAt === undefined) attention.push({ id: `inquiry-${item._id}`, kind: 'inquiry', title: item.definition.title, reasons: ['Review inquiry'], href, at: item._creationTime });
      events.push({ id: `inquiry-${item._id}-received`, kind: 'inquiry', title: item.definition.title, event: 'Inquiry received', source: 'website', at: item._creationTime, href });
      if (item.reviewedAt !== undefined) events.push({ id: `inquiry-${item._id}-reviewed`, kind: 'inquiry', title: item.definition.title, event: 'Inquiry reviewed', source: 'website', at: item.reviewedAt, href });
    }
    const sort = <T extends { at: number; id: string }>(items: T[]) => items.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
    return { attention: sort(attention), events: sort(events), complete, relevant: { commerce: enabled.commerce || !!orders.length || !!movements.length, appointments: enabled.appointments || !!bookings.length || !!candidates.length, forms: enabled.forms || !!rows.length } };
  },
});
