import { defineTable } from 'convex/server';
import { v } from 'convex/values';
export const returnLine = v.object({ variantId: v.id('productVariants'), quantity: v.number(), sellableQuantity: v.number() });
export const dispositionLine = v.object({ variantId: v.id('productVariants'), quantity: v.number() });
export const returnQuantity = v.object({ variantId: v.id('productVariants'), returnedQuantity: v.number(), sellableQuantity: v.number(), restockedQuantity: v.number(), unsellableDisposedQuantity: v.number() });
export const orderReturnActions = defineTable({
  businessId: v.id('businesses'), orderId: v.id('orders'), kind: v.union(v.literal('approval'), v.literal('restock'), v.literal('unsellable'), v.literal('classification')),
  lines: v.array(returnLine), reason: v.string(), actorId: v.id('identities'), at: v.number(), operationId: v.string(), signature: v.string(),
}).index('by_business_kind_operation', ['businessId', 'kind', 'operationId']).index('by_order', ['orderId']).index('by_business_operation', ['businessId', 'operationId']).index('by_business_at', ['businessId', 'at']);
export const orderRefundApprovals = defineTable({
  reviewVersion: v.optional(v.string()),
  businessId: v.id('businesses'), orderId: v.id('orders'), receiptId: v.id('orderReceipts'), amountPaise: v.number(), reason: v.string(),
  actorId: v.id('identities'), approvedAt: v.number(), operationId: v.string(),
}).index('by_order', ['orderId']).index('by_business_operation', ['businessId', 'operationId']).index('by_business_at', ['businessId', 'approvedAt']);
// Mutable projection only: original approvals and outflows remain immutable.
export const orderRefundApprovalUsage = defineTable({
  businessId: v.id('businesses'), orderId: v.id('orders'), receiptId: v.id('orderReceipts'), approvalOperationId: v.string(), recordedPaise: v.number(),
}).index('by_business_approval', ['businessId', 'approvalOperationId']);

// Owner financial decisions are independent of goods disposition and actual cash.
export const orderMoneyReviews = defineTable({
  businessId: v.id('businesses'), orderId: v.id('orders'), receiptId: v.id('orderReceipts'), version: v.string(),
  outcome: v.union(v.literal('refund_approved'), v.literal('no_further_refund')), approvedAmountPaise: v.optional(v.number()),
  reason: v.string(), actorId: v.id('identities'), at: v.number(), operationId: v.string(),
}).index('by_order', ['orderId']).index('by_business_operation', ['businessId', 'operationId']).index('by_business_at', ['businessId', 'at']);
