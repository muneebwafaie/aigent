import { ConvexError, v } from 'convex/values';
import { mutation, query, type QueryCtx } from './_generated/server';
import { paginationOptsValidator } from 'convex/server';
import type { Doc } from './_generated/dataModel';
import { externalPaymentMethod } from './lib/orderSchema';
import { tokenDigest } from './lib/appointmentRules';
import { requireIdentity, requireOwner } from './lib/access';
import { ownedStockVariant, releaseCancelledOrderStock, restockReturnedOrderStock } from './lib/onlineStock';
import { ownedOrderForAdjustment } from './lib/orderLifecycle';

function explanation(input: string) {
  const reason = input.trim();
  if (!reason || reason.length > 500) throw new ConvexError('Enter a reason in 1–500 characters.');
  return reason;
}
function operationKey(operationId: string) {
  if (!/^[A-Za-z0-9:_-]{8,100}$/.test(operationId)) throw new ConvexError('Use a valid operation ID.');
}
export const requestCancellation = mutation({
  args: { businessId: v.string(), orderId: v.string(), token: v.string(), reason: v.string() },
  handler: async (ctx, { businessId: inputBusiness, orderId: inputOrder, token, reason: input }) => {
    const businessId = ctx.db.normalizeId('businesses', inputBusiness), orderId = ctx.db.normalizeId('orders', inputOrder);
    if (!businessId || !orderId || !/^[a-f0-9]{64}$/.test(token)) throw new ConvexError('Order link unavailable.');
    const order = await ctx.db.get('orders', orderId);
    if (!order || order.businessId !== businessId || !order.tokenHash || await tokenDigest(token) !== order.tokenHash) throw new ConvexError('Order link unavailable.');
    for (const item of order.items) await ownedStockVariant(ctx, { businessId, productId: item.productId, variantId: item.variantId });
    const reason = explanation(input);
    if (order.cancellationStatus) {
      if (order.cancellationReason !== reason) throw new ConvexError('Cancellation was already requested with a different reason. Contact the retailer.');
      return { requestedAt: order.cancellationRequestedAt };
    }
    if (order.acceptanceStatus === 'rejected') throw new ConvexError('This request was rejected. Contact the retailer.');
    const requestedAt = Date.now();
    await ctx.db.patch('orders', orderId, { cancellationStatus: 'requested', cancellationReason: reason, cancellationRequestedAt: requestedAt });
    return { requestedAt };
  },
});
export const resolveCancellation = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), decision: v.union(v.literal('confirm'), v.literal('decline')), reason: v.string(), operationId: v.string() },
  handler: async (ctx, { businessId, orderId, decision, reason: input, operationId }) => {
    const order = await ownedOrderForAdjustment(ctx, businessId, orderId), reason = explanation(input);
    operationKey(operationId);
    const status = decision === 'confirm' ? 'confirmed' as const : 'declined' as const;
    const previous = await ctx.db.query('orders').withIndex('by_business_cancellation_operation', q => q.eq('businessId', businessId).eq('cancellationOperationId', operationId)).unique();
    if (previous) {
      if (previous._id !== orderId || previous.cancellationStatus !== status || previous.cancellationResolution !== reason) throw new ConvexError('This operation ID was already used for a different cancellation decision.');
      return { resolvedAt: previous.cancellationResolvedAt };
    }
    if (order.cancellationStatus !== 'requested') throw new ConvexError('Review an unresolved cancellation request first.');
    if (decision === 'confirm' && order.acceptanceStatus === 'accepted' && order.fulfillmentStatus === 'unfulfilled') await releaseCancelledOrderStock(ctx, order);
    const actor = await requireIdentity(ctx);
    if (!actor) throw new ConvexError('Sign in again to continue.');
    const resolvedAt = Date.now();
    await ctx.db.patch('orders', orderId, { cancellationStatus: status, cancellationResolution: reason, cancellationResolvedAt: resolvedAt, cancellationResolvedBy: actor._id, cancellationOperationId: operationId });
    return { resolvedAt };
  },
});

export const approveReturn = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), reason: v.string(), operationId: v.string() },
  handler: async (ctx, { businessId, orderId, reason: input, operationId }) => {
    const order = await ownedOrderForAdjustment(ctx, businessId, orderId), reason = explanation(input);
    operationKey(operationId);
    const previous = await ctx.db.query('orders').withIndex('by_business_return_operation', q => q.eq('businessId', businessId).eq('returnApproval.operationId', operationId)).unique();
    if (previous) {
      if (previous._id !== orderId || previous.returnApproval?.reason !== reason) throw new ConvexError('This operation ID was already used for a different return approval.');
      return { approvedAt: previous.returnApproval.approvedAt };
    }
    if (order.returnApproval) throw new ConvexError('The full merchandise return was already approved.');
    if (order.acceptanceStatus !== 'accepted' || order.fulfillmentStatus !== 'fulfilled') throw new ConvexError('Only fulfilled merchandise can have a return approved.');
    const actor = await requireIdentity(ctx);
    if (!actor) throw new ConvexError('Sign in again to continue.');
    const approvedAt = Date.now();
    await ctx.db.patch('orders', orderId, { returnApproval: { reason, approvedAt, actorId: actor._id, operationId } });
    return { approvedAt };
  },
});
export const restockReturn = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), note: v.string(), operationId: v.string() },
  handler: async (ctx, { businessId, orderId, note: input, operationId }) => {
    const order = await ownedOrderForAdjustment(ctx, businessId, orderId), note = explanation(input);
    operationKey(operationId);
    const previous = await ctx.db.query('orders').withIndex('by_business_restock_operation', q => q.eq('businessId', businessId).eq('returnRestock.operationId', operationId)).unique();
    if (previous) {
      if (previous._id !== orderId || previous.returnRestock?.note !== note) throw new ConvexError('This operation ID was already used for a different restock.');
      return { restockedAt: previous.returnRestock.restockedAt };
    }
    if (order.returnRestock) throw new ConvexError('This return was already restocked.');
    const actorId = await restockReturnedOrderStock(ctx, order), restockedAt = Date.now();
    await ctx.db.patch('orders', orderId, { returnRestock: { note, restockedAt, actorId, operationId } });
    return { restockedAt };
  },
});

async function originalReceipt(ctx: QueryCtx, order: Doc<'orders'>) {
  const receipt = await ctx.db.query('orderReceipts').withIndex('by_order', q => q.eq('orderId', order._id)).unique();
  if (!receipt || receipt.businessId !== order.businessId || receipt.orderId !== order._id || receipt.currency !== order.currency || receipt.source !== order.source || receipt.amountPaise !== order.totalPaise || order.paymentStatus !== 'paid') throw new ConvexError('A full original external receipt is required for a refund.');
  return receipt;
}
export const approveRefund = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), receiptId: v.id('orderReceipts'), amountPaise: v.number(), reason: v.string(), operationId: v.string() },
  handler: async (ctx, { businessId, orderId, receiptId, amountPaise, reason: input, operationId }) => {
    const order = await ownedOrderForAdjustment(ctx, businessId, orderId), reason = explanation(input);
    operationKey(operationId);
    const receipt = await originalReceipt(ctx, order);
    if (receiptId !== receipt._id || !Number.isSafeInteger(amountPaise) || amountPaise < 1 || amountPaise !== receipt.amountPaise) throw new ConvexError('Approve exactly the full original receipt amount in INR paise.');
    const previous = await ctx.db.query('orders').withIndex('by_business_refund_approval_operation', q => q.eq('businessId', businessId).eq('refundApproval.operationId', operationId)).unique();
    if (previous) {
      if (previous._id !== orderId || previous.refundApproval?.reason !== reason || previous.refundApproval.receiptId !== receiptId || previous.refundApproval.amountPaise !== amountPaise) throw new ConvexError('This operation ID was already used for a different refund approval.');
      return { approvedAt: previous.refundApproval.approvedAt };
    }
    if (order.refundApproval) throw new ConvexError('The full refund was already approved.');
    if (order.cancellationStatus !== 'confirmed' && !order.returnApproval) throw new ConvexError('Confirm cancellation or approve the full merchandise return before approving a refund.');
    const actor = await requireIdentity(ctx);
    if (!actor) throw new ConvexError('Sign in again to continue.');
    const approvedAt = Date.now();
    await ctx.db.patch('orders', orderId, { refundApproval: { receiptId, amountPaise, reason, operationId, actorId: actor._id, approvedAt } });
    return { approvedAt };
  },
});
export const recordRefund = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), amountPaise: v.number(), method: externalPaymentMethod, reference: v.string(), note: v.string(), operationId: v.string() },
  handler: async (ctx, { businessId, orderId, amountPaise, method, reference: inputReference, note: inputNote, operationId }) => {
    const order = await ownedOrderForAdjustment(ctx, businessId, orderId), receipt = await originalReceipt(ctx, order);
    const reference = inputReference.trim(), note = inputNote.trim();
    operationKey(operationId);
    if (!Number.isSafeInteger(amountPaise) || amountPaise < 1 || reference.length > 120 || note.length > 500) throw new ConvexError('Use positive whole INR paise, a reference up to 120 characters and a note up to 500 characters.');
    const approval = order.refundApproval;
    if (!approval || approval.receiptId !== receipt._id || approval.amountPaise !== receipt.amountPaise) throw new ConvexError('Owner approval of this receipt-backed full refund is required.');
    const previous = await ctx.db.query('orderRefunds').withIndex('by_business_operation', q => q.eq('businessId', businessId).eq('operationId', operationId)).unique();
    if (previous) {
      if (previous.orderId !== orderId || previous.receiptId !== receipt._id || previous.amountPaise !== amountPaise || previous.method !== method || previous.reference !== reference || previous.note !== note) throw new ConvexError('This operation ID was already used for a different refund.');
      return { refundId: previous._id, recordedAt: previous.recordedAt };
    }
    if (await ctx.db.query('orderRefunds').withIndex('by_order', q => q.eq('orderId', orderId)).unique()) throw new ConvexError('The full external refund has already been recorded.');
    if (amountPaise !== approval.amountPaise) throw new ConvexError('Record exactly the approved full receipt amount in INR paise.');
    const actor = await requireIdentity(ctx);
    if (!actor) throw new ConvexError('Sign in again to continue.');
    const recordedAt = Date.now();
    const refundId = await ctx.db.insert('orderRefunds', { businessId, orderId, receiptId: receipt._id, source: receipt.source, currency: receipt.currency,
      amountPaise, method, reference, note, operationId, actorId: actor._id, recordedAt, approvedAt: approval.approvedAt, approvedBy: approval.actorId, approvalOperationId: approval.operationId, approvalReason: approval.reason });
    return { refundId, recordedAt };
  },
});
// Owner-only append-only cash outflow ledger, indexed for later financial reports.
export const refundHistory = query({
  args: { businessId: v.id('businesses'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    return ctx.db.query('orderRefunds').withIndex('by_business_recorded', q => q.eq('businessId', businessId)).order('desc').paginate(paginationOpts);
  },
});
