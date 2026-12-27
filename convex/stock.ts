import { ConvexError, v } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import { mutation, query } from './_generated/server';
import { requireOwner } from './lib/access';
import { adjustOnlineAllocation, balanceDetails, onlineBalance, ownedStockVariant } from './lib/onlineStock';
import { stockReason } from './lib/onlineStockSchema';

const reference = { businessId: v.id('businesses'), productId: v.id('products'), variantId: v.id('productVariants') };
export const variants = query({
  args: { businessId: v.id('businesses'), productId: v.id('products'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, productId, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    const product = await ctx.db.get('products', productId);
    if (!product || product.businessId !== businessId) throw new ConvexError('This product is unavailable to this business.');
    const result = await ctx.db.query('productVariants').withIndex('by_product', q => q.eq('productId', productId)).paginate(paginationOpts);
    return { ...result, page: result.page.filter(v => v.businessId === businessId).map(v => ({ id: v._id, size: v.size, color: v.color,
      active: product.draft.variantIds.includes(v._id) || !!(product.isPublished && product.published?.variants.some(p => p.id === v._id)),
    })) };
  },
});
// The exact owner destination can identify its variant without scanning a list.
export const describe = query({
  args: reference,
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.businessId);
    const { product, variant } = await ownedStockVariant(ctx, args);
    return { productName: product.published?.name ?? product.draft.name, size: variant.size, color: variant.color };
  },
});
export const get = query({
  args: reference,
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.businessId);
    const { active } = await ownedStockVariant(ctx, args);
    return { ...balanceDetails(await onlineBalance(ctx, args)), active };
  },
});
export const history = query({
  args: { ...reference, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts, ...args }) => {
    await requireOwner(ctx, args.businessId);
    await ownedStockVariant(ctx, args);
    const result = await ctx.db.query('onlineStockMovements').withIndex('by_variant_revision', q => q.eq('variantId', args.variantId)).order('desc').paginate(paginationOpts);
    return { ...result, page: result.page.map(m => ({ id: m._id, occurredAt: m._creationTime, revision: m.revision, reason: m.reason, quantity: m.quantity, note: m.note,
      allocatedBefore: m.allocatedBefore, allocatedAfter: m.allocatedAfter, committedBefore: m.committedBefore, committedAfter: m.committedAfter,
      availableQuantity: m.allocatedAfter - m.committedAfter,
    })) };
  },
});
export const adjust = mutation({
  args: { ...reference, reason: stockReason, quantity: v.number(), note: v.string(), operationId: v.string(), expectedRevision: v.number() },
  handler: adjustOnlineAllocation,
});
