import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const stockReason = v.union(v.literal('opening'), v.literal('restock'), v.literal('damage'), v.literal('correction'));
export const onlineStockBalances = defineTable({
  businessId: v.id('businesses'), productId: v.id('products'), variantId: v.id('productVariants'),
  location: v.literal('ONLINE'), allocatedQuantity: v.number(), committedQuantity: v.number(), availableQuantity: v.optional(v.number()), revision: v.number(),
}).index('by_variant', ['variantId']).index('by_business_available', ['businessId', 'availableQuantity']);
export const onlineStockMovements = defineTable({
  businessId: v.id('businesses'), productId: v.id('products'), variantId: v.id('productVariants'),
  location: v.literal('ONLINE'), actorId: v.id('identities'),
  reason: v.union(stockReason, v.literal('accepted_sale'), v.literal('fulfilled_sale'), v.literal('cancellation_release'), v.literal('sellable_return')), orderId: v.optional(v.id('orders')),
  quantity: v.number(), note: v.string(), operationId: v.string(), expectedRevision: v.number(), revision: v.number(),
  allocatedBefore: v.number(), allocatedAfter: v.number(), committedBefore: v.number(), committedAfter: v.number(),
}).index('by_business', ['businessId']).index('by_variant_revision', ['variantId', 'revision']).index('by_business_operation', ['businessId', 'operationId']);
