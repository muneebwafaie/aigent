import { ConvexError, v } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import { mergedStream, stream, EmptyStream, SingletonStream, type QueryStream } from 'convex-helpers/server/stream';
import { query, mutation, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import schema from './schema';
import { ActivityStream } from './lib/activityStream';
import { ownedStockVariant, onlineBalance, balanceDetails } from './lib/onlineStock';
import { requireOwner } from './lib/access';
import { capabilitySetup } from './lib/capabilitySetup';
import { reviewFor } from './appointmentConflicts';
import { day, hasProtectedCommitment } from './lib/appointmentRules';
import { returnOpen, refundTotals, moneyReviewOpen } from './lib/orderReturns';
import { noCapabilities } from './lib/capabilities';

export type AttentionItem = { id: string; kind: 'order' | 'appointment' | 'inquiry' | 'stock'; title: string; reasons: string[]; href: string; at: number };
export type ActivityEvent = { id: string; kind: AttentionItem['kind']; title: string; event: string; source: 'website' | 'phone' | 'walk-in' | 'owner'; at: number; href: string; amountPaise?: number; quantities?: { variantId: Id<'productVariants'>; quantity: number; sellableQuantity: number }[] };
const scope = { businessId: v.id('businesses') };
const filters = { kind: v.optional(v.string()), source: v.optional(v.string()), from: v.optional(v.number()), through: v.optional(v.number()) };
const pageOptions = (opts: { numItems: number; cursor: string | null; endCursor?: string | null }) => ({ ...opts, numItems: Math.min(50, opts.numItems), maximumRowsRead: 100, maximumBytesRead: 1_000_000 });
async function ownedOrder(ctx: QueryCtx, businessId: Id<'businesses'>, id: Id<'orders'>) {
  const order = await ctx.db.get('orders', id);
  if (!order || order.businessId !== businessId) throw new ConvexError('Activity order unavailable in this business.');
  return order;
}
async function ownedBooking(ctx: QueryCtx, businessId: Id<'businesses'>, id: Id<'appointments'>) {
  const booking = await ctx.db.get('appointments', id);
  if (!booking || booking.businessId !== businessId) throw new ConvexError('Activity appointment unavailable in this business.');
  return booking;
}
async function relevance(ctx: QueryCtx, businessId: Id<'businesses'>) {
  const setup = await capabilitySetup(ctx, businessId), enabled = setup?.published ?? setup?.draft ?? noCapabilities;
  const [order, booking, inquiry, movement] = await Promise.all([
    ctx.db.query('orders').withIndex('by_business', q => q.eq('businessId', businessId)).first(),
    ctx.db.query('appointments').withIndex('by_business', q => q.eq('businessId', businessId)).first(),
    ctx.db.query('inquirySubmissions').withIndex('by_business', q => q.eq('businessId', businessId)).first(),
    ctx.db.query('onlineStockMovements').withIndex('by_business', q => q.eq('businessId', businessId)).first(),
  ]);
  return { enabled, relevant: { commerce: enabled.commerce || !!order || !!movement, appointments: enabled.appointments || !!booking, forms: enabled.forms || !!inquiry } };
}
function orderEvent(order: Doc<'orders'>, suffix: string, event: string, at: number): ActivityEvent {
  return { id: `order-${order._id}-${suffix}`, kind: 'order', title: `Order P-${order._id}`, event, source: order.source, at, href: `/dashboard/${order.businessId}/orders/${order._id}` };
}
function bookingEvent(booking: Doc<'appointments'>, suffix: string, event: string, at: number): ActivityEvent {
  return { id: `appointment-${booking._id}-${suffix}`, kind: 'appointment', title: booking.serviceName, event, source: booking.source, at, href: `/dashboard/${booking.businessId}/appointments/${booking._id}` };
}
function historyStream(ctx: QueryCtx, businessId: Id<'businesses'>, args: { kind?: string; source?: string; from?: number; through?: number }) {
  const db = stream(ctx.db, schema), streams: QueryStream<ActivityEvent>[] = [];
  const start = args.from ?? 0, end = args.through ?? Number.MAX_SAFE_INTEGER;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) throw new ConvexError('Use a valid activity date interval.');
  function add<T extends object>(rows: QueryStream<T>, key: string, project: (row: T) => Promise<ActivityEvent | null>, creation = false) {
    const kind = key === 'stock' ? 'stock' : key.startsWith('inquiry-') ? 'inquiry' : ['confirmed', 'cancelled', 'attendance', 'appointment-money', 'review', 'move'].includes(key) ? 'appointment' : 'order';
    if (args.kind && args.kind !== 'all' && args.kind !== kind) return;
    if ((kind === 'order' || kind === 'inquiry') && args.source && !['all', 'website'].includes(args.source) || kind === 'appointment' && args.source === 'owner') return;
    streams.push(new ActivityStream(rows.map(project), key, creation));
  }
  for (const [field, suffix, label] of [
    ['submittedAt', 'requested', 'Order requested'], ['acceptedAt', 'accepted', 'Request accepted'], ['rejectedAt', 'rejected', 'Request rejected'],
    ['fulfilledAt', 'fulfilled', 'Order fulfilled'], ['cancellationRequestedAt', 'cancellation-requested', 'Cancellation requested'],
    ['cancellationResolvedAt', 'cancellation-resolved', 'Cancellation resolved'], ['returnApproval.approvedAt', 'return-approved', 'Merchandise return approved'],
    ['returnRestock.restockedAt', 'return-restocked', 'Sellable return restocked'], ['refundApproval.approvedAt', 'refund-approved', 'External refund approved'],
  ] as const) {
    const index = `activity_${field.replace('.', '_')}` as 'activity_submittedAt' | 'activity_acceptedAt' | 'activity_rejectedAt' | 'activity_fulfilledAt' | 'activity_cancellationRequestedAt' | 'activity_cancellationResolvedAt' | 'activity_returnApproval_approvedAt' | 'activity_returnRestock_restockedAt' | 'activity_refundApproval_approvedAt';
    const rows = db.query('orders').withIndex(index, q => q.eq('businessId', businessId).gte(field, start).lt(field, end)).order('desc');
    add(rows, suffix, async order => {
      if ((field.startsWith('return') && order.returnQuantities !== undefined) || (field.startsWith('refund') && order.approvedRefundPaise !== undefined)) return null;
      const at = field === 'returnApproval.approvedAt' ? order.returnApproval!.approvedAt : field === 'returnRestock.restockedAt' ? order.returnRestock!.restockedAt : field === 'refundApproval.approvedAt' ? order.refundApproval!.approvedAt : order[field]!;
      return orderEvent(order, suffix, field === 'cancellationResolvedAt' ? order.cancellationStatus === 'confirmed' ? 'Cancellation confirmed' : 'Cancellation declined' : label, at);
    });
  }
  for (const [table, label] of [['orderReceipts', 'External order receipt recorded'], ['orderRefunds', 'External order refund recorded']] as const) {
    add(db.query(table).withIndex('by_business_recorded', q => q.eq('businessId', businessId).gte('recordedAt', start).lt('recordedAt', end)).order('desc'), table, async row => {
      const order = await ownedOrder(ctx, businessId, row.orderId);
      return { ...orderEvent(order, 'money', label, row.recordedAt), id: `order-money-${row._id}`, amountPaise: row.amountPaise };
    });
  }
  add(db.query('orderReturnActions').withIndex('by_business_at', q => q.eq('businessId', businessId).gte('at', start).lt('at', end)).order('desc'), 'return-action', async row => ({
    ...orderEvent(await ownedOrder(ctx, businessId, row.orderId), 'return', row.kind === 'approval' ? 'Merchandise return approved' : row.kind === 'restock' ? 'Sellable return restocked' : row.kind === 'classification' ? 'Returned merchandise classified' : 'Unsellable return disposed', row.at), id: `order-return-${row._id}`, quantities: row.lines,
  }));
  add(db.query('orderRefundApprovals').withIndex('by_business_at', q => q.eq('businessId', businessId).gte('approvedAt', start).lt('approvedAt', end)).order('desc'), 'refund-approval', async row => ({
    ...orderEvent(await ownedOrder(ctx, businessId, row.orderId), 'refund', 'External refund approved', row.approvedAt), id: `order-refund-approval-${row._id}`, amountPaise: row.amountPaise,
  }));
  add(db.query('orderMoneyReviews').withIndex('by_business_at', q => q.eq('businessId', businessId).gte('at', start).lt('at', end)).order('desc').filterWith(async row => row.outcome === 'no_further_refund'), 'money-review', async row => ({
    ...orderEvent(await ownedOrder(ctx, businessId, row.orderId), 'money-review', 'Money review completed; no further refund', row.at), id: `order-money-review-${row._id}`,
  }));
  add(db.query('orderDeliveryQuotes').withIndex('activity_quotedAt', q => q.eq('businessId', businessId).gte('quotedAt', start).lt('quotedAt', end)).order('desc'), 'quote', async row => ({ ...orderEvent(await ownedOrder(ctx, businessId, row.orderId), 'quote', 'Delivery quote offered', row.quotedAt), id: `quote-${row._id}` }));
  add(db.query('orderDeliveryAgreements').withIndex('activity_agreedAt', q => q.eq('businessId', businessId).gte('agreedAt', start).lt('agreedAt', end)).order('desc'), 'agreement', async row => {
    const order = await ownedOrder(ctx, businessId, row.orderId), quote = await ctx.db.get('orderDeliveryQuotes', row.quoteId);
    if (!quote || quote.businessId !== businessId || quote.orderId !== row.orderId) throw new ConvexError('Activity quote unavailable in this business.');
    return { ...orderEvent(order, 'agreement', 'Delivery quote agreed', row.agreedAt), id: `agreement-${row._id}` };
  });
  for (const [field, suffix, label] of [['confirmedAt', 'confirmed', 'Appointment confirmed'], ['cancelledAt', 'cancelled', 'Appointment cancelled'], ['attendanceRecordedAt', 'attendance', 'Appointment completed']] as const) {
    add(db.query('appointments').withIndex(`activity_${field}`, q => q.eq('businessId', businessId).gte(field, start).lt(field, end)).order('desc'), suffix, async booking => bookingEvent(booking, suffix, field === 'attendanceRecordedAt' && booking.status === 'no-show' ? 'Appointment marked no-show' : label, booking[field]!));
  }
  add(db.query('appointmentMoney').withIndex('by_business_recorded', q => q.eq('businessId', businessId).gte('recordedAt', start).lt('recordedAt', end)).order('desc'), 'appointment-money', async row => ({ ...bookingEvent(await ownedBooking(ctx, businessId, row.appointmentId), 'money', row.kind === 'receipt' ? 'External appointment receipt recorded' : 'External appointment refund recorded', row.recordedAt), id: `appointment-money-${row._id}` }));
  add(db.query('appointmentConflictReviews').withIndex('activity_acknowledgedAt', q => q.eq('businessId', businessId).gte('acknowledgedAt', start).lt('acknowledgedAt', end)).order('desc'), 'review', async row => ({ ...bookingEvent(await ownedBooking(ctx, businessId, row.appointmentId), 'review', 'Appointment configuration acknowledged', row.acknowledgedAt), id: `appointment-review-${row._id}` }));
  add(db.query('appointmentReschedules').withIndex('activity_changedAt', q => q.eq('businessId', businessId).gte('changedAt', start).lt('changedAt', end)).order('desc'), 'move', async row => ({ ...bookingEvent(await ownedBooking(ctx, businessId, row.appointmentId), 'move', 'Appointment rescheduled', row.changedAt), id: `appointment-move-${row._id}` }));
  const movementLabels = { opening: 'Online stock opening', restock: 'Online stock restock', damage: 'Online stock damage', correction: 'Online stock correction', accepted_sale: 'Stock committed to accepted order', fulfilled_sale: 'Stock consumed by fulfillment', cancellation_release: 'Stock commitment released by cancellation', sellable_return: 'Sellable returned stock added' };
  add(db.query('onlineStockMovements').withIndex('by_business', q => q.eq('businessId', businessId).gte('_creationTime', start).lt('_creationTime', end)).order('desc'), 'stock', async row => {
    const { product, variant } = await ownedStockVariant(ctx, row), order = row.orderId ? await ownedOrder(ctx, businessId, row.orderId) : null;
    return { id: `stock-${row._id}`, kind: 'stock', title: `${product.published?.name ?? product.draft.name} · ${variant.size} · ${variant.color}`, event: movementLabels[row.reason], source: order?.source ?? 'owner', at: row._creationTime, href: `/dashboard/${businessId}/products/${product._id}/stock/${variant._id}` };
  }, true);
  for (const reviewed of [false, true]) {
    const rows = reviewed ? db.query('inquirySubmissions').withIndex('activity_reviewedAt', q => q.eq('businessId', businessId).gte('reviewedAt', start).lt('reviewedAt', end)).order('desc') : db.query('inquirySubmissions').withIndex('by_business', q => q.eq('businessId', businessId).gte('_creationTime', start).lt('_creationTime', end)).order('desc');
    add(rows, reviewed ? 'inquiry-reviewed' : 'inquiry-received', async item => {
      const form = await ctx.db.get('inquiryForms', item.formId);
      if (!form || form.businessId !== businessId) throw new ConvexError('Activity inquiry unavailable in this business.');
      return { id: `inquiry-${item._id}-${reviewed ? 'reviewed' : 'received'}`, kind: 'inquiry', title: item.definition.title, event: reviewed ? 'Inquiry reviewed' : 'Inquiry received', source: 'website', at: reviewed ? item.reviewedAt! : item._creationTime, href: `/dashboard/${businessId}/forms/${item.formId}/submissions/${item._id}` };
    }, !reviewed);
  }
  return (streams.length ? mergedStream(streams, ['at', 'action', '_creationTime', '_id']) : new EmptyStream<ActivityEvent>('desc', ['at', 'action', '_creationTime', '_id'])).filterWith(async event => (!args.kind || args.kind === 'all' || event.kind === args.kind) && (!args.source || args.source === 'all' || event.source === args.source));
}

type AttentionGroup = { items: AttentionItem[] };
async function attentionStream(ctx: QueryCtx, businessId: Id<'businesses'>, currentMinute: number) {
  if (!Number.isSafeInteger(currentMinute)) throw new ConvexError('Use a valid current minute.');
  const { enabled } = await relevance(ctx, businessId), db = stream(ctx.db, schema), streams: QueryStream<AttentionGroup>[] = [];
  async function stockItem(productId: Id<'products'>, variantId: Id<'productVariants'>, reason: string, at: number, needed = 1): Promise<AttentionItem | null> {
    const reference = { businessId, productId, variantId }, { product, variant } = await ownedStockVariant(ctx, reference);
    const stock = balanceDetails(await onlineBalance(ctx, reference));
    return stock.availableQuantity < needed ? { id: `stock-${variantId}`, kind: 'stock', title: `${product.published?.name ?? product.draft.name} · ${variant.size} · ${variant.color}`, reasons: [reason], href: `/dashboard/${businessId}/products/${productId}/stock/${variantId}`, at } : null;
  }
  type StockCandidate = { productId: Id<'products'>; variantId: Id<'productVariants'>; at: number; needed: number };
  const variantFields = ['variantId', '_creationTime', '_id'];
  function stockReferences<T extends object>(rows: QueryStream<T>, references: (row: T) => StockCandidate[]) {
    return rows.flatMap<StockCandidate>(async row => {
      const entries = references(row).map(reference => new SingletonStream<StockCandidate>(reference, 'desc', variantFields, [reference.variantId, 0, reference.variantId], []));
      return entries.length ? mergedStream(entries, variantFields) : new EmptyStream<StockCandidate>('desc', variantFields);
    }, variantFields);
  }
  // Disjoint candidate partitions: completed/rejected requests cannot displace
  // pending requests. Other action categories have their own indexed ranges.
  function bucket(order: Doc<'orders'>) {
    if (order.acceptanceStatus === 'requested' && order.cancellationStatus !== 'confirmed') return 'pending';
    if (order.cancellationStatus === 'requested') return 'cancellation';
    if (order.cancellationStatus !== 'confirmed' && order.acceptanceStatus !== 'rejected' && ['needs_quote', 'quoted'].includes(order.delivery?.status ?? '')) return 'delivery';
    if (returnOpen(order)) return order.returnWorkOpen === undefined ? 'legacy-return' : 'return';
    if (order.refundWorkOpen === true) return 'refund';
    if (order.refundApproval && order.refundWorkOpen === undefined) return 'legacy-refund';
    if (moneyReviewOpen(order)) return order.moneyReviewOpen === undefined ? order.returnApproval ? 'legacy-money-return' : 'legacy-money-cancel' : 'money-review';
    return '';
  }
  const candidates = [
    ['pending', db.query('orders').withIndex('by_business_acceptance', q => q.eq('businessId', businessId).eq('acceptanceStatus', 'requested'))],
    ['cancellation', db.query('orders').withIndex('by_business_cancellation', q => q.eq('businessId', businessId).eq('cancellationStatus', 'requested'))],
    ['delivery', db.query('orders').withIndex('by_business_delivery', q => q.eq('businessId', businessId).eq('delivery.status', 'needs_quote'))],
    ['delivery', db.query('orders').withIndex('by_business_delivery', q => q.eq('businessId', businessId).eq('delivery.status', 'quoted'))],
    ['return', db.query('orders').withIndex('by_business_return_work', q => q.eq('businessId', businessId).eq('returnWorkOpen', true))],
    ['legacy-return', db.query('orders').withIndex('by_business_legacy_return', q => q.eq('businessId', businessId).eq('returnWorkOpen', undefined).gte('returnApproval.approvedAt', 0))],
    ['refund', db.query('orders').withIndex('by_business_refund_work', q => q.eq('businessId', businessId).eq('refundWorkOpen', true))],
    ['legacy-refund', db.query('orders').withIndex('by_business_legacy_refund', q => q.eq('businessId', businessId).eq('refundWorkOpen', undefined).gte('refundApproval.approvedAt', 0))],
    ['money-review', db.query('orders').withIndex('by_business_money_review', q => q.eq('businessId', businessId).eq('moneyReviewOpen', true))],
    ['legacy-money-return', db.query('orders').withIndex('by_business_legacy_money_return', q => q.eq('businessId', businessId).eq('moneyReviewOpen', undefined).gte('returnApproval.approvedAt', 0))],
    ['legacy-money-cancel', db.query('orders').withIndex('by_business_legacy_money_cancel', q => q.eq('businessId', businessId).eq('moneyReviewOpen', undefined).eq('cancellationStatus', 'confirmed'))],
  ] as const;
  for (const [category, candidate] of candidates) {
    const rows = candidate;
    streams.push(new ActivityStream(rows.order('desc').filterWith(async order => bucket(order) === category).map(async order => {
      const reasons: string[] = [], items: AttentionItem[] = [];
      if (order.acceptanceStatus === 'requested' && order.cancellationStatus !== 'confirmed') {
        reasons.push('Decide pending request');
      }
      if (order.cancellationStatus !== 'confirmed' && order.acceptanceStatus !== 'rejected') {
        if (order.delivery?.status === 'needs_quote') reasons.push('Offer outside-coverage delivery quote');
        if (order.delivery?.status === 'quoted') reasons.push('Await shopper agreement to delivery quote');
      }
      if (order.cancellationStatus === 'requested') reasons.push('Review cancellation request');
      if (returnOpen(order)) reasons.push('Review approved return; restock only received sellable units');
      const receipt = await ctx.db.query('orderReceipts').withIndex('by_order', q => q.eq('orderId', order._id)).unique();
      const refund = await ctx.db.query('orderRefunds').withIndex('by_order', q => q.eq('orderId', order._id)).first();
      if (receipt && receipt.businessId !== businessId || refund && refund.businessId !== businessId) throw new ConvexError('Activity money unavailable in this business.');
      const totals = await refundTotals(ctx, order);
      if (totals.pendingPaise > 0) reasons.push('Record approved external refund');
      if (receipt && moneyReviewOpen(order)) reasons.push('Review external refund');
      if (reasons.length) items.unshift({ id: `order-${order._id}`, kind: 'order', title: `Order P-${order._id}`, reasons, at: order.submittedAt, href: `/dashboard/${businessId}/orders/${order._id}` });
      return items.length ? { items } : null;
    }), category, !['legacy-return', 'legacy-refund', 'legacy-money-return'].includes(category)));
  }
  // Stock joins consume one page row per saved line, rather than inspecting
  // every line of twenty large requests before the pagination budget can act.
  const pendingStock = stockReferences(db.query('orders').withIndex('by_business_acceptance', q => q.eq('businessId', businessId).eq('acceptanceStatus', 'requested')).order('desc').filterWith(async order => order.cancellationStatus !== 'confirmed'),
    order => order.items.map(line => ({ productId: line.productId, variantId: line.variantId, at: order.submittedAt, needed: line.quantity })));
  streams.push(new ActivityStream(pendingStock.map(async reference => {
    const item = await stockItem(reference.productId, reference.variantId, 'Insufficient online allocation for a pending request', reference.at, reference.needed);
    return item ? { items: [item] } : null;
  }), 'order-stock', true));
  const inquiry = db.query('inquirySubmissions').withIndex('activity_reviewedAt', q => q.eq('businessId', businessId).eq('reviewedAt', undefined)).order('desc');
  streams.push(new ActivityStream(inquiry.map(async item => {
    const form = await ctx.db.get('inquiryForms', item.formId);
    if (!form || form.businessId !== businessId) throw new ConvexError('Activity inquiry unavailable in this business.');
    return { items: [{ id: `inquiry-${item._id}`, kind: 'inquiry', title: item.definition.title, reasons: ['Review inquiry'], at: item._creationTime, href: `/dashboard/${businessId}/forms/${item.formId}/submissions/${item._id}` }] };
  }), 'inquiry', true));
  for (const status of ['confirmed', 'completed', 'no-show', 'cancelled'] as const) {
    // Confirmed records are filtered by protection before conflict inspection;
    // pagination advances across any historical/acknowledged candidates.
    const bookings = status !== 'cancelled' ? db.query('appointments').withIndex('by_business_status_start', q => q.eq('businessId', businessId).eq('status', status).gte('startsAt', currentMinute - day)) : db.query('appointments').withIndex('by_business_status', q => q.eq('businessId', businessId).eq('status', status));
    streams.push(new ActivityStream(bookings.order('desc').map(async booking => {
      const reasons: string[] = [];
      if (status !== 'cancelled' && booking.startsAt >= currentMinute - day && hasProtectedCommitment(booking, currentMinute)) {
        const review = await reviewFor(ctx, businessId, booking._id, currentMinute);
        if (review.active && (review.resourceConflict || review.issues.length && !review.acknowledged)) reasons.push(review.resourceConflict ? 'Resolve appointment resource conflict' : 'Review booked appointment terms');
      }
      if (status === 'cancelled') {
        const receipt = await ctx.db.query('appointmentMoney').withIndex('by_appointment_kind', q => q.eq('appointmentId', booking._id).eq('kind', 'receipt')).unique();
        const refund = await ctx.db.query('appointmentMoney').withIndex('by_appointment_kind', q => q.eq('appointmentId', booking._id).eq('kind', 'refund')).unique();
        if (receipt && receipt.businessId !== businessId || refund && refund.businessId !== businessId) throw new ConvexError('Activity money unavailable in this business.');
        if (receipt && !refund) reasons.push('Review cancelled appointment external refund');
      }
      return reasons.length ? { items: [{ id: `appointment-${booking._id}`, kind: 'appointment', title: booking.serviceName, reasons, at: booking.startsAt, href: `/dashboard/${businessId}/appointments/${booking._id}` }] } : null;
    }), `appointment-${status}`, status === 'cancelled'));
  }
  if (enabled.commerce) {
    // Initialized zero allocations have their own unresolved-state index; newer
    // healthy stock movements and products cannot push these records out.
    for (const availability of [0, undefined]) streams.push(new ActivityStream(db.query('onlineStockBalances').withIndex('by_business_available', q => q.eq('businessId', businessId).eq('availableQuantity', availability)).order('desc').map(async balance => {
      if (balance.allocatedQuantity !== balance.committedQuantity) return null;
      const { product } = await ownedStockVariant(ctx, balance);
      if (!product.isPublished || !product.published?.variants.some(variant => variant.id === balance.variantId)) return null;
      const item = await stockItem(balance.productId, balance.variantId, 'No available online allocation', product.updatedAt);
      return item ? { items: [item] } : null;
    }), `zero-stock-${availability ?? 'legacy'}`, true));
    // A published variant may have no opening allocation yet. Continue through
    // these products with bounded pages; never claim a complete recent prefix.
    const variants = stockReferences(db.query('products').withIndex('by_business_published', q => q.eq('businessId', businessId).eq('isPublished', true)).order('desc'),
      product => (product.published?.variants ?? []).map(variant => ({ productId: product._id, variantId: variant.id, at: product.updatedAt, needed: 1 })));
    streams.push(new ActivityStream(variants.map(async reference => {
      if (await onlineBalance(ctx, { businessId, ...reference })) return null;
      const item = await stockItem(reference.productId, reference.variantId, 'No available online allocation', reference.at);
      return item ? { items: [item] } : null;
    }), 'uninitialized-stock', true));
  }
  return mergedStream(streams, ['at', 'action', '_creationTime', '_id']);
}
// Upgrade only derived attention indexes. Bounded resumable owner-authorized
// batches preserve the original commercial records, audit and timestamps.
export const prepare = mutation({
  args: scope,
  handler: async (ctx, { businessId }) => {
    await requireOwner(ctx, businessId);
    const balances = await ctx.db.query('onlineStockBalances').withIndex('by_business_available', q => q.eq('businessId', businessId).eq('availableQuantity', undefined)).take(100);
    for (const balance of balances) await ctx.db.patch('onlineStockBalances', balance._id, { availableQuantity: balance.allocatedQuantity - balance.committedQuantity });
    const orders = await stream(ctx.db, schema).query('orders').withIndex('by_business_work_indexed', q => q.eq('businessId', businessId).eq('workIndexed', undefined)).paginate({ numItems: 50, cursor: null, maximumRowsRead: 50, maximumBytesRead: 1_000_000 });
    for (const order of orders.page) {
      const totals = await refundTotals(ctx, order);
      await ctx.db.patch('orders', order._id, { workIndexed: true, returnWorkOpen: returnOpen(order), refundWorkOpen: totals.pendingPaise > 0,
        cancellationMoneyWorkOpen: order.cancellationStatus === 'confirmed' && order.paymentStatus === 'paid' && totals.refundedPaise === 0 });
    }
    const moneyReviews = await stream(ctx.db, schema).query('orders').withIndex('by_business_money_review', q => q.eq('businessId', businessId).eq('moneyReviewOpen', undefined)).paginate({ numItems: 50, cursor: null, maximumRowsRead: 50, maximumBytesRead: 1_000_000 });
    for (const order of moneyReviews.page) await ctx.db.patch('orders', order._id, { moneyReviewOpen: moneyReviewOpen(order) });
    return { done: balances.length < 100 && orders.isDone && moneyReviews.isDone };
  },
});
export const history = query({
  args: { ...scope, ...filters, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, paginationOpts, ...args }) => {
    await requireOwner(ctx, businessId);
    return historyStream(ctx, businessId, args).paginate(pageOptions(paginationOpts));
  },
});
export const attention = query({
  args: { ...scope, currentMinute: v.number(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, currentMinute, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    const result = await (await attentionStream(ctx, businessId, currentMinute)).paginate(pageOptions(paginationOpts));
    return { ...result, page: result.page.flatMap(group => group.items) };
  },
});
export const context = query({
  args: scope,
  handler: async (ctx, { businessId }) => {
    await requireOwner(ctx, businessId);
    return { relevant: (await relevance(ctx, businessId)).relevant };
  },
});
export const snapshot = query({
  args: { ...scope, currentMinute: v.number() },
  handler: async (ctx, { businessId, currentMinute }) => {
    await requireOwner(ctx, businessId);
    const { relevant } = await relevance(ctx, businessId);
    const work = await (await attentionStream(ctx, businessId, currentMinute)).paginate(pageOptions({ numItems: 50, cursor: null }));
    const activity = await historyStream(ctx, businessId, {}).paginate(pageOptions({ numItems: 50, cursor: null }));
    return { attention: Array.from(new Map(work.page.flatMap(group => group.items).map(item => [item.id, item])).values()), events: activity.page, complete: work.isDone && activity.isDone, relevant };
  },
});
