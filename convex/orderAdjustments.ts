import { ConvexError, v } from 'convex/values';
import { mutation, query, type QueryCtx, type MutationCtx } from './_generated/server';
import { paginationOptsValidator } from 'convex/server';
import type { Doc } from './_generated/dataModel';
import { externalPaymentMethod } from './lib/orderSchema';
import { tokenDigest } from './lib/appointmentRules';
import { requireIdentity, requireOwner } from './lib/access';
import { ownedStockVariant, releaseCancelledOrderStock, restockReturnedOrderStock } from './lib/onlineStock';
import { returnLine, dispositionLine } from './lib/orderReturnSchema';
import { returnQuantities, returnOpen, refundTotals, approvalUsage, moneyReviewOpen, moneyReviewVersion } from './lib/orderReturns';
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
    await ctx.db.patch('orders', orderId, { moneyReviewOpen: moneyReviewOpen({ ...order, cancellationStatus: status, cancellationOperationId: operationId, cancellationResolvedAt: resolvedAt }), cancellationMoneyWorkOpen: status === 'confirmed' && order.paymentStatus === 'paid' && (await refundTotals(ctx, order)).refundedPaise === 0, cancellationStatus: status, cancellationResolution: reason, cancellationResolvedAt: resolvedAt, cancellationResolvedBy: actor._id, cancellationOperationId: operationId });
    return { resolvedAt };
  },
});

function commandSignature(lines: { variantId: string; quantity: number; sellableQuantity?: number }[] | undefined) {
  return JSON.stringify(lines ? [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId)).map(line => ({ variantId: line.variantId, quantity: line.quantity, ...(line.sellableQuantity === undefined ? {} : { sellableQuantity: line.sellableQuantity }) })) : null);
}
async function previousReturn(ctx: MutationCtx, order: Doc<'orders'>, kind: 'approval' | 'restock' | 'unsellable' | 'classification', operationId: string, reason: string, signature: string) {
  const previous = await ctx.db.query('orderReturnActions').withIndex('by_business_kind_operation', q => q.eq('businessId', order.businessId).eq('kind', kind).eq('operationId', operationId)).unique();
  if (previous) {
    if (previous.orderId !== order._id || previous.kind !== kind || previous.reason !== reason || previous.signature !== signature) throw new ConvexError(`This operation ID was already used for a different ${kind === 'approval' ? 'return approval' : kind === 'restock' ? 'restock' : 'disposition'}.`);
    return previous.at;
  }
  // Saved full-order approvals/restocks predate the append-only action table.
  const legacy = kind === 'approval' ? await ctx.db.query('orders').withIndex('by_business_return_operation', q => q.eq('businessId', order.businessId).eq('returnApproval.operationId', operationId)).unique()
    : kind === 'restock' ? await ctx.db.query('orders').withIndex('by_business_restock_operation', q => q.eq('businessId', order.businessId).eq('returnRestock.operationId', operationId)).unique() : null;
  if (legacy) {
    if (legacy._id !== order._id || signature !== 'null' || (kind === 'approval' ? legacy.returnApproval?.reason : legacy.returnRestock?.note) !== reason) throw new ConvexError(`This operation ID was already used for a different ${kind === 'approval' ? 'return approval' : 'restock'}.`);
    return kind === 'approval' ? legacy.returnApproval!.approvedAt : legacy.returnRestock!.restockedAt;
  }
  return null;
}
async function preserveLegacyReturn(ctx: MutationCtx, order: Doc<'orders'>) {
  if (order.returnQuantities !== undefined || !order.returnApproval) return;
  const approval = order.returnApproval;
  const version = moneyReviewVersion(order);
  if (version !== null && !moneyReviewOpen(order)) await ctx.db.patch('orders', order._id, { moneyReviewedVersion: version, moneyReviewOpen: false });
  const lines = order.items.map(item => ({ variantId: item.variantId, quantity: item.quantity, sellableQuantity: item.quantity }));
  for (const action of [{ kind: 'approval' as const, reason: approval.reason, at: approval.approvedAt, actorId: approval.actorId, operationId: approval.operationId },
    ...(order.returnRestock ? [{ kind: 'restock' as const, reason: order.returnRestock.note, at: order.returnRestock.restockedAt, actorId: order.returnRestock.actorId, operationId: order.returnRestock.operationId }] : [])]) {
    const existing = await ctx.db.query('orderReturnActions').withIndex('by_business_kind_operation', q => q.eq('businessId', order.businessId).eq('kind', action.kind).eq('operationId', action.operationId)).unique();
    if (!existing) await ctx.db.insert('orderReturnActions', { businessId: order.businessId, orderId: order._id, ...action, lines, signature: 'null' });
  }
}
function validLines(lines: { variantId: string; quantity: number; sellableQuantity?: number }[]) {
  if (!lines.length || lines.length > 50 || new Set(lines.map(line => line.variantId)).size !== lines.length || lines.some(line => !Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.sellableQuantity !== undefined && (!Number.isSafeInteger(line.sellableQuantity) || line.sellableQuantity < 0 || line.sellableQuantity > line.quantity))) throw new ConvexError('Select distinct saved lines and positive whole returned quantities, with sellable quantities from zero to the returned quantity.');
}
export const approveReturn = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), reason: v.string(), operationId: v.string(), lines: v.optional(v.array(returnLine)) },
  handler: async (ctx, { businessId, orderId, reason: input, operationId, lines: inputLines }) => {
    const order = await ownedOrderForAdjustment(ctx, businessId, orderId), reason = explanation(input);
    operationKey(operationId);
    const signature = commandSignature(inputLines), previous = await previousReturn(ctx, order, 'approval', operationId, reason, signature);
    if (previous !== null) return { approvedAt: previous };
    if (order.acceptanceStatus !== 'accepted' || order.fulfillmentStatus !== 'fulfilled') throw new ConvexError('Only fulfilled merchandise can have a return approved.');
    const lines = inputLines ?? order.items.map(item => ({ variantId: item.variantId, quantity: item.quantity, sellableQuantity: item.quantity }));
    validLines(lines);
    const quantities = returnQuantities(order);
    for (const line of lines) {
      const saved = order.items.find(item => item.variantId === line.variantId), quantity = quantities.find(item => item.variantId === line.variantId);
      if (!saved || !quantity || line.quantity > saved.quantity - quantity.returnedQuantity) throw new ConvexError('Returned quantities exceed fulfilled units not already returned.');
      quantity.returnedQuantity += line.quantity; quantity.sellableQuantity += line.sellableQuantity;
    }
    const actor = await requireIdentity(ctx);
    if (!actor) throw new ConvexError('Sign in again to continue.');
    const approvedAt = Date.now();
    await ctx.db.insert('orderReturnActions', { businessId, orderId, kind: 'approval', lines, reason, actorId: actor._id, at: approvedAt, operationId, signature });
    await ctx.db.patch('orders', orderId, { returnQuantities: quantities, returnWorkOpen: true, moneyReviewOpen: moneyReviewOpen({ ...order, returnQuantities: quantities }),
      ...(!order.returnApproval ? { returnApproval: { reason, approvedAt, actorId: actor._id, operationId } } : {}) });
    return { approvedAt };
  },
});
async function disposeReturn(ctx: MutationCtx, args: { businessId: Doc<'orders'>['businessId']; orderId: Doc<'orders'>['_id']; note: string; operationId: string; lines?: { variantId: Doc<'productVariants'>['_id']; quantity: number }[] }, kind: 'restock' | 'unsellable') {
  const order = await ownedOrderForAdjustment(ctx, args.businessId, args.orderId), reason = explanation(args.note);
  operationKey(args.operationId);
  const signature = commandSignature(args.lines), previous = await previousReturn(ctx, order, kind, args.operationId, reason, signature);
  if (previous !== null) return previous;
  if (order.fulfillmentStatus !== 'fulfilled' || !order.returnApproval) throw new ConvexError('Approve a fulfilled merchandise return before disposing of returned units.');
  await preserveLegacyReturn(ctx, order);
  const quantities = returnQuantities(order);
  const remaining = (line: typeof quantities[number]) => kind === 'restock' ? line.sellableQuantity - line.restockedQuantity : line.returnedQuantity - line.sellableQuantity - line.unsellableDisposedQuantity;
  const lines = args.lines ?? quantities.filter(line => remaining(line) > 0).map(line => ({ variantId: line.variantId, quantity: remaining(line) }));
  if (!lines.length) throw new ConvexError(kind === 'restock' ? 'All sellable returned units are already restocked.' : 'All unsellable returned units are already disposed.');
  validLines(lines);
  for (const line of lines) {
    const quantity = quantities.find(item => item.variantId === line.variantId);
    if (!quantity || line.quantity > remaining(quantity)) throw new ConvexError(kind === 'restock' ? 'Restock exceeds received sellable returned units not already restocked.' : 'Disposition exceeds unsellable returned units not already disposed.');
    if (kind === 'restock') quantity.restockedQuantity += line.quantity;
    else quantity.unsellableDisposedQuantity += line.quantity;
  }
  const actor = await requireIdentity(ctx);
  if (!actor) throw new ConvexError('Sign in again to continue.');
  if (kind === 'restock') await restockReturnedOrderStock(ctx, order, lines, args.operationId);
  const at = Date.now();
  await ctx.db.insert('orderReturnActions', { businessId: args.businessId, orderId: args.orderId, kind, lines: lines.map(line => ({ ...line, sellableQuantity: kind === 'restock' ? line.quantity : 0 })), reason, actorId: actor._id, at, operationId: args.operationId, signature });
  await ctx.db.patch('orders', order._id, { returnQuantities: quantities, returnWorkOpen: returnOpen({ ...order, returnQuantities: quantities }),
    ...(kind === 'restock' && !order.returnRestock ? { returnRestock: { note: reason, restockedAt: at, actorId: actor._id, operationId: args.operationId } } : {}) });
  return at;
}
export const restockReturn = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), note: v.string(), operationId: v.string(), lines: v.optional(v.array(dispositionLine)) },
  handler: async (ctx, args) => ({ restockedAt: await disposeReturn(ctx, args, 'restock') }),
});
export const disposeUnsellableReturn = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), note: v.string(), operationId: v.string(), lines: v.optional(v.array(dispositionLine)) },
  handler: async (ctx, args) => ({ disposedAt: await disposeReturn(ctx, args, 'unsellable') }),
});
export const classifyReturn = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), lines: v.array(v.object({ variantId: v.id('productVariants'), sellableQuantity: v.number() })), note: v.string(), operationId: v.string() },
  handler: async (ctx, { businessId, orderId, lines, note: input, operationId }) => {
    const order = await ownedOrderForAdjustment(ctx, businessId, orderId), reason = explanation(input);
    operationKey(operationId);
    const signature = JSON.stringify([...lines].sort((a, b) => a.variantId.localeCompare(b.variantId)).map(line => ({ variantId: line.variantId, sellableQuantity: line.sellableQuantity })));
    const previous = await previousReturn(ctx, order, 'classification', operationId, reason, signature);
    if (previous !== null) return { classifiedAt: previous };
    if (order.fulfillmentStatus !== 'fulfilled' || !order.returnApproval || !lines.length || lines.length > 50 || new Set(lines.map(line => line.variantId)).size !== lines.length) throw new ConvexError('Select distinct received return lines for inspection.');
    const quantities = returnQuantities(order);
    for (const line of lines) {
      const quantity = quantities.find(item => item.variantId === line.variantId);
      if (!quantity || !quantity.returnedQuantity || !Number.isSafeInteger(line.sellableQuantity) || line.sellableQuantity < quantity.restockedQuantity || line.sellableQuantity > quantity.returnedQuantity - quantity.unsellableDisposedQuantity) throw new ConvexError('Classification must preserve already restocked and already disposed units.');
      quantity.sellableQuantity = line.sellableQuantity;
    }
    const actor = await requireIdentity(ctx);
    if (!actor) throw new ConvexError('Sign in again to continue.');
    await preserveLegacyReturn(ctx, order);
    const classifiedAt = Date.now();
    await ctx.db.insert('orderReturnActions', { businessId, orderId, kind: 'classification', reason, at: classifiedAt, operationId, signature, actorId: actor._id,
      lines: lines.map(line => ({ ...line, quantity: quantities.find(item => item.variantId === line.variantId)!.returnedQuantity })) });
    await ctx.db.patch('orders', orderId, { returnQuantities: quantities, returnWorkOpen: returnOpen({ ...order, returnQuantities: quantities }) });
    return { classifiedAt };
  },
});
export const returnHistory = query({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, orderId, paginationOpts }) => {
    await ownedOrderForAdjustment(ctx, businessId, orderId);
    return ctx.db.query('orderReturnActions').withIndex('by_order', q => q.eq('orderId', orderId)).order('desc').paginate({ ...paginationOpts, numItems: Math.min(20, paginationOpts.numItems), maximumBytesRead: 300_000 });
  },
});

async function originalReceipt(ctx: QueryCtx, order: Doc<'orders'>) {
  const receipt = await ctx.db.query('orderReceipts').withIndex('by_order', q => q.eq('orderId', order._id)).unique();
  if (!receipt || receipt.businessId !== order.businessId || receipt.orderId !== order._id || receipt.currency !== order.currency || receipt.source !== order.source || receipt.amountPaise !== order.totalPaise || order.paymentStatus !== 'paid') throw new ConvexError('A full original external receipt is required for a refund.');
  return receipt;
}
export const approveRefund = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), receiptId: v.id('orderReceipts'), amountPaise: v.number(), reason: v.string(), operationId: v.string(), reviewVersion: v.optional(v.string()) },
  handler: async (ctx, { businessId, orderId, receiptId, amountPaise, reason: input, operationId, reviewVersion: expectedVersion }) => {
    const order = await ownedOrderForAdjustment(ctx, businessId, orderId), reason = explanation(input);
    operationKey(operationId);
    const receipt = await originalReceipt(ctx, order);
    if (receiptId !== receipt._id || !Number.isSafeInteger(amountPaise) || amountPaise < 1 || amountPaise > receipt.amountPaise) throw new ConvexError('Use the full original receipt and a positive whole INR paise amount up to its remaining refundable amount.');
    const previous = await ctx.db.query('orderRefundApprovals').withIndex('by_business_operation', q => q.eq('businessId', businessId).eq('operationId', operationId)).unique();
    const legacy = previous ? null : await ctx.db.query('orders').withIndex('by_business_refund_approval_operation', q => q.eq('businessId', businessId).eq('refundApproval.operationId', operationId)).unique();
    const approval = previous ?? legacy?.refundApproval;
    if (approval) {
      if ((previous?.orderId ?? legacy?._id) !== orderId || approval.reason !== reason || approval.receiptId !== receiptId || approval.amountPaise !== amountPaise || expectedVersion !== undefined && approval.reviewVersion !== expectedVersion) throw new ConvexError('This operation ID was already used for a different refund approval.');
      return { approvedAt: approval.approvedAt };
    }
    if (await ctx.db.query('orderMoneyReviews').withIndex('by_business_operation', q => q.eq('businessId', businessId).eq('operationId', operationId)).unique()) throw new ConvexError('This operation ID was already used for a different money review.');
    const reviewVersion = moneyReviewVersion(order);
    if (expectedVersion !== undefined && expectedVersion !== reviewVersion) throw new ConvexError('The money review changed. Review the current returned quantities and cancellation.');
    const totals = await refundTotals(ctx, order);
    if (amountPaise > receipt.amountPaise - totals.approvedPaise) throw new ConvexError('The amount exceeds the remaining refundable amount after existing approvals.');
    if (order.cancellationStatus !== 'confirmed' && !order.returnApproval) throw new ConvexError('Confirm cancellation or approve the merchandise return before approving a refund.');
    const actor = await requireIdentity(ctx);
    if (!actor) throw new ConvexError('Sign in again to continue.');
    if (order.refundApproval && order.approvedRefundPaise === undefined) {
      const legacy = order.refundApproval;
      if (!await ctx.db.query('orderRefundApprovals').withIndex('by_business_operation', q => q.eq('businessId', businessId).eq('operationId', legacy.operationId)).unique()) await ctx.db.insert('orderRefundApprovals', { businessId, orderId, ...legacy });
    }
    const approvedAt = Date.now(), approvalFields = { ...(reviewVersion !== null ? { reviewVersion } : {}), receiptId, amountPaise, reason, operationId, actorId: actor._id, approvedAt };
    await ctx.db.insert('orderRefundApprovals', { businessId, orderId, ...approvalFields });
    if (reviewVersion !== null) await ctx.db.insert('orderMoneyReviews', { businessId, orderId, receiptId, version: reviewVersion, outcome: 'refund_approved', approvedAmountPaise: amountPaise, reason, actorId: actor._id, at: approvedAt, operationId });
    await ctx.db.insert('orderRefundApprovalUsage', { businessId, orderId, receiptId, approvalOperationId: operationId, recordedPaise: 0 });
    await ctx.db.patch('orders', orderId, { moneyReviewedVersion: reviewVersion ?? undefined, moneyReviewOpen: false, cancellationMoneyWorkOpen: false, refundApproval: approvalFields, approvedRefundPaise: totals.approvedPaise + amountPaise, refundedPaise: totals.refundedPaise, refundWorkOpen: true });
    return { approvedAt };
  },
});
// An explicit decision about the remaining payment; never an outflow, approval
// cancellation, merchandise disposition or stock command.
export const completeMoneyReview = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), receiptId: v.id('orderReceipts'), reviewVersion: v.string(), reason: v.string(), operationId: v.string() },
  handler: async (ctx, { businessId, orderId, receiptId, reviewVersion, reason: input, operationId }) => {
    const order = await ownedOrderForAdjustment(ctx, businessId, orderId), receipt = await originalReceipt(ctx, order), reason = explanation(input);
    operationKey(operationId);
    if (receiptId !== receipt._id) throw new ConvexError('Review the original receipt for this order.');
    const previous = await ctx.db.query('orderMoneyReviews').withIndex('by_business_operation', q => q.eq('businessId', businessId).eq('operationId', operationId)).unique();
    if (previous) {
      if (previous.orderId !== orderId || previous.receiptId !== receiptId || previous.version !== reviewVersion || previous.outcome !== 'no_further_refund' || previous.reason !== reason) throw new ConvexError('This operation ID was already used for a different money review.');
      // An old acknowledgement must not apply its decision to later returns.
      return { reviewedAt: previous.at };
    }
    if (await ctx.db.query('orderRefundApprovals').withIndex('by_business_operation', q => q.eq('businessId', businessId).eq('operationId', operationId)).unique() || order.refundApproval?.operationId === operationId) throw new ConvexError('This operation ID was already used for a different money review.');
    const version = moneyReviewVersion(order);
    if (version === null || version !== reviewVersion) throw new ConvexError('The money review changed. Review the current returned quantities and cancellation.');
    if (!moneyReviewOpen(order)) throw new ConvexError('This money review is already completed for these received quantities and cancellation.');
    const actor = await requireIdentity(ctx);
    if (!actor) throw new ConvexError('Sign in again to continue.');
    const reviewedAt = Date.now();
    await ctx.db.insert('orderMoneyReviews', { businessId, orderId, receiptId, version, outcome: 'no_further_refund', reason, actorId: actor._id, at: reviewedAt, operationId });
    await ctx.db.patch('orders', orderId, { moneyReviewedVersion: version, moneyReviewOpen: false, cancellationMoneyWorkOpen: false });
    return { reviewedAt };
  },
});
export const moneyReviewHistory = query({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, orderId, paginationOpts }) => {
    await ownedOrderForAdjustment(ctx, businessId, orderId);
    return ctx.db.query('orderMoneyReviews').withIndex('by_order', q => q.eq('orderId', orderId)).order('desc').paginate({ ...paginationOpts, numItems: Math.min(20, paginationOpts.numItems), maximumBytesRead: 300_000 });
  },
});
export const recordRefund = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), amountPaise: v.number(), method: externalPaymentMethod, reference: v.string(), note: v.string(), operationId: v.string(), approvalOperationId: v.optional(v.string()) },
  handler: async (ctx, { businessId, orderId, amountPaise, method, reference: inputReference, note: inputNote, operationId, approvalOperationId }) => {
    const order = await ownedOrderForAdjustment(ctx, businessId, orderId), receipt = await originalReceipt(ctx, order);
    const reference = inputReference.trim(), note = inputNote.trim();
    operationKey(operationId);
    if (!Number.isSafeInteger(amountPaise) || amountPaise < 1 || reference.length > 120 || note.length > 500) throw new ConvexError('Use positive whole INR paise, a reference up to 120 characters and a note up to 500 characters.');
    const previous = await ctx.db.query('orderRefunds').withIndex('by_business_operation', q => q.eq('businessId', businessId).eq('operationId', operationId)).unique();
    if (previous) {
      if (previous.orderId !== orderId || previous.receiptId !== receipt._id || previous.amountPaise !== amountPaise || previous.method !== method || previous.reference !== reference || previous.note !== note || approvalOperationId !== undefined && previous.approvalOperationId !== approvalOperationId) throw new ConvexError('This operation ID was already used for a different refund.');
      return { refundId: previous._id, recordedAt: previous.recordedAt };
    }
    const key = approvalOperationId ?? order.refundApproval?.operationId;
    const saved = key ? await ctx.db.query('orderRefundApprovals').withIndex('by_business_operation', q => q.eq('businessId', businessId).eq('operationId', key)).unique() : null;
    const approval = saved ?? (order.refundApproval?.operationId === key ? order.refundApproval : null);
    if (!approval || saved && saved.orderId !== orderId || approval.receiptId !== receipt._id) throw new ConvexError('Owner approval of this receipt-backed refund is required.');
    const usage = await approvalUsage(ctx, order, approval);
    if (!usage.remainingPaise) throw new ConvexError('This approved external refund has already been recorded.');
    if (amountPaise > usage.remainingPaise) throw new ConvexError('The amount exceeds the remaining approved refund amount.');
    const totals = await refundTotals(ctx, order);
    if (amountPaise > receipt.amountPaise - totals.refundedPaise) throw new ConvexError('The amount exceeds the remaining refundable receipt amount.');
    const actor = await requireIdentity(ctx);
    if (!actor) throw new ConvexError('Sign in again to continue.');
    if (!saved) await ctx.db.insert('orderRefundApprovals', { businessId, orderId, receiptId: approval.receiptId, amountPaise: approval.amountPaise,
      reason: approval.reason, actorId: approval.actorId, approvedAt: approval.approvedAt, operationId: approval.operationId });
    const recordedAt = Date.now();
    const refundId = await ctx.db.insert('orderRefunds', { businessId, orderId, receiptId: receipt._id, source: receipt.source, currency: receipt.currency,
      amountPaise, method, reference, note, operationId, actorId: actor._id, recordedAt, approvedAmountPaise: approval.amountPaise, approvedAt: approval.approvedAt, approvedBy: approval.actorId, approvalOperationId: approval.operationId, approvalReason: approval.reason });
    const recordedPaise = usage.recordedPaise + amountPaise;
    if (usage.balance) await ctx.db.patch('orderRefundApprovalUsage', usage.balance._id, { recordedPaise });
    else await ctx.db.insert('orderRefundApprovalUsage', { businessId, orderId, receiptId: receipt._id, approvalOperationId: approval.operationId, recordedPaise });
    const refundedPaise = totals.refundedPaise + amountPaise;
    await ctx.db.patch('orders', orderId, { cancellationMoneyWorkOpen: false, refundedPaise, approvedRefundPaise: totals.approvedPaise, refundWorkOpen: totals.approvedPaise > refundedPaise });
    return { refundId, recordedAt };
  },
});
export const orderRefundHistory = query({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, orderId, paginationOpts }) => {
    await ownedOrderForAdjustment(ctx, businessId, orderId);
    return ctx.db.query('orderRefunds').withIndex('by_order', q => q.eq('orderId', orderId)).order('desc').paginate({ ...paginationOpts, numItems: Math.min(20, paginationOpts.numItems), maximumBytesRead: 300_000 });
  },
});
export const refundApprovalHistory = query({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, orderId, paginationOpts }) => {
    const order = await ownedOrderForAdjustment(ctx, businessId, orderId);
    const result = await ctx.db.query('orderRefundApprovals').withIndex('by_order', q => q.eq('orderId', orderId)).order('desc').paginate({ ...paginationOpts, numItems: Math.min(20, paginationOpts.numItems), maximumBytesRead: 300_000 });
    return { ...result, page: await Promise.all(result.page.map(async approval => {
      const usage = await approvalUsage(ctx, order, approval);
      return { ...approval, recordedPaise: usage.recordedPaise, remainingPaise: usage.remainingPaise, recorded: usage.remainingPaise === 0 };
    })) };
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
