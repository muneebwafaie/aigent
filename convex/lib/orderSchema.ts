import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const cartLine = v.object({ productId: v.id('products'), variantId: v.id('productVariants'), quantity: v.number(), expectedUnitPricePaise: v.number() });
export const requestArgs = { businessId: v.id('businesses'), hostname: v.string(), items: v.array(cartLine), shopperName: v.string(), phone: v.string(), pickupArrangement: v.string() };
export const orderSettings = defineTable({ businessId: v.id('businesses'), whatsappPhone: v.string(), pickupInstructions: v.string() }).index('by_business', ['businessId']);
export const orders = defineTable({
  businessId: v.id('businesses'), source: v.literal('website'),
  // Request decisions are independent of fulfillment and money.
  acceptanceStatus: v.union(v.literal('requested'), v.literal('accepted'), v.literal('rejected')),
  acceptedAt: v.optional(v.number()), acceptedBy: v.optional(v.id('identities')),
  rejectedAt: v.optional(v.number()), rejectedBy: v.optional(v.id('identities')), rejectionReason: v.optional(v.string()),
  fulfillmentStatus: v.literal('unfulfilled'), paymentStatus: v.literal('unpaid'),
  businessName: v.string(), businessContact: v.string(), whatsappPhone: v.string(), currency: v.literal('INR'),
  items: v.array(v.object({ productId: v.id('products'), variantId: v.id('productVariants'), publishedRevision: v.number(),
    name: v.string(), description: v.string(), size: v.string(), color: v.string(), quantity: v.number(), unitPricePaise: v.number(), lineTotalPaise: v.number() })),
  subtotalPaise: v.number(), pickupFeePaise: v.number(), totalPaise: v.number(),
  shopperName: v.string(), phone: v.string(), pickup: v.object({ method: v.literal('pickup'), instructions: v.string(), arrangement: v.string() }),
  submittedAt: v.number(), submissionHash: v.string(), submissionSignature: v.string(), tokenHash: v.optional(v.string()),
}).index('by_business', ['businessId']).index('by_business_source', ['businessId', 'source']).index('by_business_submission', ['businessId', 'submissionHash']);
