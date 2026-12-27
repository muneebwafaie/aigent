import { defineTable } from 'convex/server';
import { v } from 'convex/values';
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
  cancellationStatus: v.optional(v.union(v.literal('requested'), v.literal('confirmed'), v.literal('declined'))),
  cancellationReason: v.optional(v.string()), cancellationRequestedAt: v.optional(v.number()),
  cancellationResolution: v.optional(v.string()), cancellationResolvedAt: v.optional(v.number()),
  cancellationResolvedBy: v.optional(v.id('identities')), cancellationOperationId: v.optional(v.string()),
  fulfillmentStatus: v.union(v.literal('unfulfilled'), v.literal('fulfilled')),
  fulfilledAt: v.optional(v.number()), fulfilledBy: v.optional(v.id('identities')),
  returnApproval: v.optional(v.object({ reason: v.string(), approvedAt: v.number(), actorId: v.id('identities'), operationId: v.string() })),
  returnRestock: v.optional(v.object({ note: v.string(), restockedAt: v.number(), actorId: v.id('identities'), operationId: v.string() })),
  refundApproval: v.optional(v.object({ receiptId: v.id('orderReceipts'), amountPaise: v.number(), reason: v.string(), approvedAt: v.number(), actorId: v.id('identities'), operationId: v.string() })),
  paymentStatus: v.union(v.literal('unpaid'), v.literal('paid')),
  businessName: v.string(), businessContact: v.string(), whatsappPhone: v.string(), currency: v.literal('INR'),
  items: v.array(v.object({ productId: v.id('products'), variantId: v.id('productVariants'), publishedRevision: v.number(),
    name: v.string(), description: v.string(), size: v.string(), color: v.string(), quantity: v.number(), unitPricePaise: v.number(), lineTotalPaise: v.number() })),
  subtotalPaise: v.number(), pickupFeePaise: v.number(), totalPaise: v.number(),
  delivery: v.optional(deliverySnapshot),
  shopperName: v.string(), phone: v.string(), pickup: v.object({ method: v.literal('pickup'), instructions: v.string(), arrangement: v.string() }),
  submittedAt: v.number(), submissionHash: v.string(), submissionSignature: v.string(), tokenHash: v.optional(v.string()),
}).index('by_business', ['businessId']).index('by_business_source', ['businessId', 'source']).index('by_business_refund_approval_operation', ['businessId', 'refundApproval.operationId']).index('by_business_return_operation', ['businessId', 'returnApproval.operationId']).index('by_business_restock_operation', ['businessId', 'returnRestock.operationId']).index('by_business_cancellation_operation', ['businessId', 'cancellationOperationId']).index('by_business_submission', ['businessId', 'submissionHash']);
