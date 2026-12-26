import { v } from 'convex/values';

export const productDraftValidator = v.object({
  name: v.string(), description: v.string(), pricePaise: v.optional(v.number()),
  photoIds: v.array(v.id('media')), variantIds: v.array(v.id('productVariants')),
});
export const variantInputValidator = v.object({
  id: v.optional(v.id('productVariants')), size: v.string(), color: v.string(),
  priceOverridePaise: v.optional(v.number()),
});
export const publishedProductValidator = v.object({
  name: v.string(), description: v.string(), pricePaise: v.number(), photoIds: v.array(v.id('media')),
  variants: v.array(v.object({ id: v.id('productVariants'), size: v.string(), color: v.string(), pricePaise: v.number() })),
});
