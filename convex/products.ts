import { ConvexError, v } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import { mutation, query, env, type QueryCtx, type MutationCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { requireOwner } from './lib/access';
import { variantInputValidator } from './lib/productContent';
import { ownedMedia } from './lib/mediaAccess';
import { balanceDetails, onlineBalance } from './lib/onlineStock';
import { hasPublishedCommerce } from './lib/catalogAccess';

async function ownedProduct(ctx: QueryCtx | MutationCtx, businessId: Id<'businesses'>, productId: Id<'products'>) {
  const product = await ctx.db.get('products', productId);
  if (!product || product.businessId !== businessId) throw new ConvexError('This product is unavailable to this business.');
  return product;
}

async function draftDetails(ctx: QueryCtx | MutationCtx, businessId: Id<'businesses'>, productId: Id<'products'>) {
  const product = await ownedProduct(ctx, businessId, productId);
  const variants = await Promise.all(product.draft.variantIds.map(async id => {
    const variant = await ctx.db.get('productVariants', id);
    if (!variant || variant.businessId !== businessId || variant.productId !== productId) throw new ConvexError('This variant is unavailable to this product.');
    return { id: variant._id, size: variant.size, color: variant.color, priceOverridePaise: variant.priceOverridePaise };
  }));
  return { productId, revision: product.revision, publishedRevision: product.publishedRevision, isPublished: product.isPublished, mediaBase: env.CONVEX_SITE_URL, ...product.draft, variants };
}

export const list = query({
  args: { businessId: v.id('businesses'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    const result = await ctx.db.query('products').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').paginate(paginationOpts);
    return { ...result, page: result.page.map(p => ({ productId: p._id, name: p.draft.name, revision: p.revision, publishedRevision: p.publishedRevision, isPublished: p.isPublished })) };
  },
});

export const get = query({
  args: { businessId: v.id('businesses'), productId: v.id('products') },
  handler: async (ctx, { businessId, productId }) => { await requireOwner(ctx, businessId); return draftDetails(ctx, businessId, productId); },
});

export const save = mutation({
  args: { businessId: v.id('businesses'), productId: v.optional(v.id('products')), revision: v.optional(v.number()), name: v.string(), description: v.string(), pricePaise: v.optional(v.number()), photoIds: v.optional(v.array(v.id('media'))), variants: v.array(variantInputValidator) },
  handler: async (ctx, { businessId, productId, revision, name: inputName, description: inputDescription, pricePaise, photoIds = [], variants }) => {
    await requireOwner(ctx, businessId);
    const product = productId ? await ownedProduct(ctx, businessId, productId) : null;
    if (product && product.revision !== revision) throw new ConvexError('This product changed in another session. Reload this page and reopen it before saving.');
    const name = inputName.trim(), description = inputDescription.trim();
    const moneyValid = (value?: number) => value === undefined || Number.isSafeInteger(value) && value > 0 && value <= 100_000_000;
    if (name.length > 120 || description.length > 4000 || !moneyValid(pricePaise) || variants.length > 100 || variants.some(v => v.size.trim().length > 80 || v.color.trim().length > 80 || !moneyValid(v.priceOverridePaise))) throw new ConvexError('Use a name up to 120 characters, description up to 4,000, up to 100 variants and positive INR prices with at most two decimals (maximum ₹10,00,000).');
    if (photoIds.length > 12 || new Set(photoIds).size !== photoIds.length) throw new ConvexError('Use up to 12 distinct product photos.');
    await Promise.all(photoIds.map(id => ownedMedia(ctx, businessId, id)));
    const ids = variants.flatMap(v => v.id ? [v.id] : []);
    if (new Set(ids).size !== ids.length) throw new ConvexError('Each variant can appear only once.');
    // Check the referenced record itself, independently of the supplied business/product.
    for (const id of ids) {
      const variant = await ctx.db.get('productVariants', id);
      if (!variant || variant.businessId !== businessId || variant.productId !== productId) throw new ConvexError('This variant is unavailable to this product.');
    }
    const id = productId ?? await ctx.db.insert('products', { businessId, draft: { name: '', description: '', photoIds: [], variantIds: [] }, revision: 0, isPublished: false, updatedAt: Date.now() });
    const variantIds = [];
    for (const variant of variants) {
      const fields = { size: variant.size.trim(), color: variant.color.trim(), priceOverridePaise: variant.priceOverridePaise };
      if (variant.id) { await ctx.db.patch('productVariants', variant.id, fields); variantIds.push(variant.id); }
      else variantIds.push(await ctx.db.insert('productVariants', { businessId, productId: id, ...fields }));
    }
    await ctx.db.patch('products', id, { draft: { name, description, pricePaise, photoIds, variantIds }, revision: (product?.revision ?? 0) + 1, reviewedRevision: undefined, updatedAt: Date.now() });
    return draftDetails(ctx, businessId, id);
  },
});

function publicationProblems(draft: Awaited<ReturnType<typeof draftDetails>>) {
  const problems: string[] = [];
  if (!draft.photoIds.length) problems.push('Add at least one product photo.');
  if (!draft.name) problems.push('Enter a product name.');
  if (!draft.description) problems.push('Enter a product description.');
  if (draft.pricePaise === undefined) problems.push('Enter a shared product price.');
  if (!draft.variants.length || draft.variants.some(v => !v.size || !v.color)) problems.push('Define at least one variant with a size and color.');
  const options = draft.variants.map(v => JSON.stringify([v.size.toLowerCase(), v.color.toLowerCase()]));
  if (new Set(options).size !== options.length) problems.push('Use a unique size and color for each variant.');
  return problems;
}

export const review = mutation({
  args: { businessId: v.id('businesses'), productId: v.id('products') },
  handler: async (ctx, { businessId, productId }) => {
    await requireOwner(ctx, businessId);
    const draft = await draftDetails(ctx, businessId, productId);
    await ctx.db.patch('products', productId, { reviewedRevision: draft.revision });
    return { ...draft, problems: publicationProblems(draft) };
  },
});

export const publish = mutation({
  args: { businessId: v.id('businesses'), productId: v.id('products'), revision: v.number() },
  handler: async (ctx, { businessId, productId, revision }) => {
    await requireOwner(ctx, businessId);
    const product = await ownedProduct(ctx, businessId, productId);
    if (product.revision !== revision || product.reviewedRevision !== revision) throw new ConvexError('Review the current saved product before publishing.');
    const draft = await draftDetails(ctx, businessId, productId);
    const problems = publicationProblems(draft);
    if (problems.length) throw new ConvexError(problems.join(' '));
    await Promise.all(draft.photoIds.map(id => ownedMedia(ctx, businessId, id)));
    const oldPhotos = await ctx.db.query('productPhotoReferences').withIndex('by_product', q => q.eq('productId', productId)).take(12);
    for (const reference of oldPhotos) await ctx.db.delete('productPhotoReferences', reference._id);
    for (const mediaId of draft.photoIds) await ctx.db.insert('productPhotoReferences', { businessId, productId, mediaId });
    // Explicit immutable commercial snapshot. Later drafts never rewrite the live listing.
    await ctx.db.patch('products', productId, { isPublished: true, publishedRevision: revision, published: {
      name: draft.name, description: draft.description, photoIds: draft.photoIds, pricePaise: draft.pricePaise!,
      variants: draft.variants.map(variant => ({ id: variant.id, size: variant.size, color: variant.color, pricePaise: variant.priceOverridePaise ?? draft.pricePaise! })),
    } });
  },
});

export const published = query({
  args: { businessId: v.id('businesses'), hostname: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, hostname, paginationOpts }) => {
    if (!await hasPublishedCommerce(ctx, businessId, hostname)) return { page: [], isDone: true, continueCursor: '' };
    const result = await ctx.db.query('products').withIndex('by_business_published', q => q.eq('businessId', businessId).eq('isPublished', true)).order('desc').paginate(paginationOpts);
    const page = await Promise.all(result.page.filter(product => !!product.published).map(async product => ({
      productId: product._id, ...product.published!,
      variants: await Promise.all(product.published!.variants.map(async variant => ({ ...variant,
        availableQuantity: balanceDetails(await onlineBalance(ctx, { businessId, productId: product._id, variantId: variant.id })).availableQuantity,
      }))),
    })));
    return { ...result, page };
  },
});
