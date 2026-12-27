import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { returnQuantity } from './orderReturnSchema';
import { deliveryRequest, deliverySettings, deliverySnapshot } from './orderDelivery';

export const cartLine = v.object({ productId: v.id('products'), variantId: v.id('productVariants'), quantity: v.number(), expectedUnitPricePaise: v.number() });
export const requestArgs = { businessId: v.id('businesses'), hostname: v.string(), items: v.array(cartLine), shopperName: v.string(), phone: v.string(), pickupArrangement: v.string(), delivery: v.optional(deliveryRequest) };
export const orderSettings = defineTable({ businessId: v.id('businesses'), whatsappPhone: v.string(), pickupInstructions: v.string(), delivery: v.optional(deliverySettings) }).index('by_business', ['businessId']);
export const externalPaymentMethod = v.union(v.literal('cash'), v.literal('upi'), v.literal('other'));
export const orderReceipts = defineTable({
  businessId: v.id('businesses'), orderId: v.id('orders'), source: v.literal('website'), currency: v.literal('INR'),
  amountPaise: v.number(), method: externalPaymentMethod, reference: v.string(), note: v.string(),
  actorId: v.id('identities'), recordedAt: v.number(), operationId: v.string(),
}).index('by_order', ['orderId']).index('by_business_operation', ['businessId', 'operationId']).index('by_business_recorded', ['businessId', 'recordedAt']);
export const orders = defineTable({
  businessId: v.id('businesses'), source: v.literal('website'),
  // Request decisions are independent of fulfillment and money.
  acceptanceStatus: v.union(v.literal('requested'), v.literal('accepted'), v.literal('rejected')),
  acceptedAt: v.optional(v.number()), acceptedBy: v.optional(v.id('identities')),
  rejectedAt: v.optional(v.number()), rejectedBy: v.optional(v.id('identities')), rejectionReason: v.optional(v.string()),
  workIndexed: v.optional(v.boolean()), cancellationMoneyWorkOpen: v.optional(v.boolean()),
  cancellationStatus: v.optional(v.union(v.literal('requested'), v.literal('confirmed'), v.literal('declined'))),
  cancellationReason: v.optional(v.string()), cancellationRequestedAt: v.optional(v.number()),
  cancellationResolution: v.optional(v.string()), cancellationResolvedAt: v.optional(v.number()),
  cancellationResolvedBy: v.optional(v.id('identities')), cancellationOperationId: v.optional(v.string()),
  fulfillmentStatus: v.union(v.literal('unfulfilled'), v.literal('fulfilled')),
  fulfilledAt: v.optional(v.number()), fulfilledBy: v.optional(v.id('identities')),
  returnQuantities: v.optional(v.array(returnQuantity)), returnWorkOpen: v.optional(v.boolean()),
  moneyReviewOpen: v.optional(v.boolean()), moneyReviewedVersion: v.optional(v.string()),
  refundedPaise: v.optional(v.number()), approvedRefundPaise: v.optional(v.number()), refundWorkOpen: v.optional(v.boolean()),
  returnApproval: v.optional(v.object({ reason: v.string(), approvedAt: v.number(), actorId: v.id('identities'), operationId: v.string() })),
  returnRestock: v.optional(v.object({ note: v.string(), restockedAt: v.number(), actorId: v.id('identities'), operationId: v.string() })),
  refundApproval: v.optional(v.object({ reviewVersion: v.optional(v.string()), receiptId: v.id('orderReceipts'), amountPaise: v.number(), reason: v.string(), approvedAt: v.number(), actorId: v.id('identities'), operationId: v.string() })),
  paymentStatus: v.union(v.literal('unpaid'), v.literal('paid')),
  businessName: v.string(), businessContact: v.string(), whatsappPhone: v.string(), currency: v.literal('INR'),
  items: v.array(v.object({ productId: v.id('products'), variantId: v.id('productVariants'), publishedRevision: v.number(),
    name: v.string(), description: v.string(), size: v.string(), color: v.string(), quantity: v.number(), unitPricePaise: v.number(), lineTotalPaise: v.number() })),
  subtotalPaise: v.number(), pickupFeePaise: v.number(), totalPaise: v.number(),
  delivery: v.optional(deliverySnapshot),
  shopperName: v.string(), phone: v.string(), pickup: v.object({ method: v.literal('pickup'), instructions: v.string(), arrangement: v.string() }),
  submittedAt: v.number(), submissionHash: v.string(), submissionSignature: v.string(), tokenHash: v.optional(v.string()),
})
  .index('by_business', ['businessId'])
  .index('by_business_source', ['businessId', 'source'])
  .index('by_business_refund_approval_operation', ['businessId', 'refundApproval.operationId'])
  .index('by_business_return_operation', ['businessId', 'returnApproval.operationId'])
  .index('by_business_restock_operation', ['businessId', 'returnRestock.operationId'])
  .index('by_business_cancellation_operation', ['businessId', 'cancellationOperationId'])
  .index('by_business_submission', ['businessId', 'submissionHash'])
  .index('activity_submittedAt', ['businessId', 'submittedAt'])
  .index('activity_acceptedAt', ['businessId', 'acceptedAt'])
  .index('activity_rejectedAt', ['businessId', 'rejectedAt'])
  .index('activity_fulfilledAt', ['businessId', 'fulfilledAt'])
  .index('activity_cancellationRequestedAt', ['businessId', 'cancellationRequestedAt'])
  .index('activity_cancellationResolvedAt', ['businessId', 'cancellationResolvedAt'])
  .index('activity_returnApproval_approvedAt', ['businessId', 'returnApproval.approvedAt'])
  .index('activity_returnRestock_restockedAt', ['businessId', 'returnRestock.restockedAt'])
  .index('activity_refundApproval_approvedAt', ['businessId', 'refundApproval.approvedAt'])
  .index('by_business_acceptance', ['businessId', 'acceptanceStatus'])
  .index('by_business_cancellation', ['businessId', 'cancellationStatus'])
  .index('by_business_delivery', ['businessId', 'delivery.status'])
  .index('by_business_return_work', ['businessId', 'returnWorkOpen'])
  .index('by_business_refund_work', ['businessId', 'refundWorkOpen'])
  .index('by_business_legacy_return', ['businessId', 'returnWorkOpen', 'returnApproval.approvedAt'])
  .index('by_business_legacy_refund', ['businessId', 'refundWorkOpen', 'refundApproval.approvedAt'])
  .index('by_business_cancellation_money', ['businessId', 'cancellationMoneyWorkOpen'])
  .index('by_business_legacy_cancellation_money', ['businessId', 'cancellationMoneyWorkOpen', 'cancellationStatus'])
  .index('by_business_money_review', ['businessId', 'moneyReviewOpen'])
  .index('by_business_legacy_money_return', ['businessId', 'moneyReviewOpen', 'returnApproval.approvedAt'])
  .index('by_business_legacy_money_cancel', ['businessId', 'moneyReviewOpen', 'cancellationStatus'])
  .index('by_business_work_indexed', ['businessId', 'workIndexed']);
