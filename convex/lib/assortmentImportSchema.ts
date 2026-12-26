import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { importFields, mappingValidator } from './assortmentCsv';

export const assortmentRows = v.object({
  row: v.number(), ...Object.fromEntries(importFields.map(field => [field, v.string()])) as Record<typeof importFields[number], ReturnType<typeof v.string>>,
  kind: v.union(v.literal('addition'), v.literal('match'), v.literal('unmatched'), v.literal('ambiguous'), v.literal('invalid')),
  reason: v.string(), productId: v.optional(v.id('products')), variantId: v.optional(v.id('productVariants')),
  candidates: v.array(v.object({ productId: v.id('products'), name: v.string() })),
  current: v.optional(v.object({ name: v.string(), description: v.string(), pricePaise: v.optional(v.number()), photoCount: v.number(), size: v.string(), color: v.string(), priceOverridePaise: v.optional(v.number()) })),
  stock: v.object({ allocatedQuantity: v.number(), committedQuantity: v.number(), availableQuantity: v.number(), revision: v.number(), initialized: v.boolean() }),
});
export const assortmentImports = defineTable({
  businessId: v.id('businesses'), csv: v.string(), mapping: mappingValidator,
  catalogVersion: v.string(), rows: v.array(assortmentRows),
  decisions: v.optional(v.string()), result: v.optional(v.object({ applied: v.number(), skipped: v.number() })),
}).index('by_business', ['businessId']);
export const assortmentProductKeys = defineTable({ businessId: v.id('businesses'), key: v.string(), productId: v.id('products') }).index('by_business_key', ['businessId', 'key']);
export const assortmentVariantKeys = defineTable({ businessId: v.id('businesses'), productKey: v.string(), key: v.string(), productId: v.id('products'), variantId: v.id('productVariants') }).index('by_business_key', ['businessId', 'productKey', 'key']);
