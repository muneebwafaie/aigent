import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { externalPaymentMethod } from './orderSchema';

// Append-only cash movement: a refund never edits its original receipt or sale.
export const orderRefunds = defineTable({
  businessId: v.id('businesses'), orderId: v.id('orders'), receiptId: v.id('orderReceipts'),
  source: v.literal('website'), currency: v.literal('INR'), amountPaise: v.number(), method: externalPaymentMethod,
  reference: v.string(), note: v.string(), actorId: v.id('identities'), recordedAt: v.number(), operationId: v.string(),
  approvedAmountPaise: v.optional(v.number()), approvedAt: v.number(), approvedBy: v.id('identities'), approvalOperationId: v.string(), approvalReason: v.string(),
}).index('by_order_approval', ['orderId', 'approvalOperationId']).index('by_order', ['orderId']).index('by_business_operation', ['businessId', 'operationId'])
  .index('by_business_recorded', ['businessId', 'recordedAt']);
