import { ConvexError } from 'convex/values';
import type { Doc } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';

// Bounded by the immutable saved lines (at most 50), never by the number of
// refund/return commands. Legacy full approvals retain their original meaning.
export function returnQuantities(order: Doc<'orders'>) {
  return order.returnQuantities?.map(line => ({ ...line })) ?? order.items.map(item => ({ variantId: item.variantId,
    returnedQuantity: order.returnApproval ? item.quantity : 0, sellableQuantity: order.returnApproval ? item.quantity : 0,
    restockedQuantity: order.returnRestock ? item.quantity : 0, unsellableDisposedQuantity: 0 }));
}
export function returnOpen(order: Doc<'orders'>) {
  return returnQuantities(order).some(line => line.returnedQuantity > line.restockedQuantity + line.unsellableDisposedQuantity);
}
export function returnStatus(order: Doc<'orders'>) {
  const lines = returnQuantities(order);
  if (!lines.some(line => line.returnedQuantity)) return 'none';
  if (returnOpen(order)) return 'approved';
  return lines.some(line => line.unsellableDisposedQuantity) ? 'disposed' : 'restocked';
}
// Financial review binds received quantities and cancellation, independently of
// inspection, restock or disposal. Later received units always change the case.
export function moneyReviewVersion(order: Doc<'orders'>): string | null {
  const returned = returnQuantities(order).filter(line => line.returnedQuantity > 0)
    .map(line => [line.variantId, line.returnedQuantity] as const).sort(([a], [b]) => a.localeCompare(b));
  if (order.paymentStatus !== 'paid' || !returned.length && order.cancellationStatus !== 'confirmed') return null;
  return JSON.stringify([order.totalPaise, order.cancellationStatus === 'confirmed' ? order.cancellationOperationId ?? 'confirmed' : null, returned]);
}
export function moneyReviewOpen(order: Doc<'orders'>): boolean {
  const version = moneyReviewVersion(order);
  if (version === null || order.moneyReviewedVersion === version) return false;
  // Original full-order approvals explicitly reviewed the one saved return/cancel
  // case. Quantity-based records without version binding need a fresh review.
  if (order.moneyReviewedVersion === undefined && order.returnQuantities === undefined && order.refundApproval &&
    order.refundApproval.approvedAt >= Math.max(order.returnApproval?.approvedAt ?? 0, order.cancellationStatus === 'confirmed' ? order.cancellationResolvedAt ?? 0 : 0)) return false;
  return true;
}
export async function refundTotals(ctx: QueryCtx, order: Doc<'orders'>) {
  // Old installations allowed exactly one immutable refund. New mutations save
  // aggregates atomically with the append-only ledger, avoiding growing scans.
  const legacy = order.refundedPaise === undefined ? await ctx.db.query('orderRefunds').withIndex('by_order', q => q.eq('orderId', order._id)).first() : null;
  if (legacy && legacy.businessId !== order.businessId) throw new ConvexError('Refund unavailable in this business.');
  const refundedPaise = order.refundedPaise ?? legacy?.amountPaise ?? 0;
  const approvedPaise = order.approvedRefundPaise ?? order.refundApproval?.amountPaise ?? 0;
  return { refundedPaise, approvedPaise, pendingPaise: approvedPaise - refundedPaise };
}
export async function orderRefunds(ctx: QueryCtx, order: Doc<'orders'>) {
  const rows = await ctx.db.query('orderRefunds').withIndex('by_order', q => q.eq('orderId', order._id)).order('desc').take(21);
  for (const row of rows) if (row.businessId !== order.businessId || row.source !== order.source || row.currency !== order.currency) throw new ConvexError('Refund unavailable in this business.');
  return { rows: rows.slice(0, 20), complete: rows.length <= 20, ...await refundTotals(ctx, order) };
}

export async function approvalUsage(ctx: QueryCtx, order: Doc<'orders'>, approval: { operationId: string; amountPaise: number; receiptId: Doc<'orderReceipts'>['_id'] }) {
  const balance = await ctx.db.query('orderRefundApprovalUsage').withIndex('by_business_approval', q => q.eq('businessId', order.businessId).eq('approvalOperationId', approval.operationId)).unique();
  // Before the usage projection existed, an approval admitted at most one
  // outflow. Reading that one legacy record is bounded, never a growing sum.
  const legacy = balance ? null : await ctx.db.query('orderRefunds').withIndex('by_order_approval', q => q.eq('orderId', order._id).eq('approvalOperationId', approval.operationId)).first();
  if (balance && (balance.orderId !== order._id || balance.receiptId !== approval.receiptId) || legacy && (legacy.businessId !== order.businessId || legacy.receiptId !== approval.receiptId)) throw new ConvexError('Refund approval unavailable in this business.');
  const recordedPaise = balance?.recordedPaise ?? legacy?.amountPaise ?? 0;
  if (!Number.isSafeInteger(recordedPaise) || recordedPaise < 0 || recordedPaise > approval.amountPaise) throw new ConvexError('Refund approval balance unavailable.');
  return { balance, recordedPaise, remainingPaise: approval.amountPaise - recordedPaise };
}
