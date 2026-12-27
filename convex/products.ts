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
      const fields = { matchingOptions: JSON.stringify([variant.size.trim().toLowerCase(), variant.color.trim().toLowerCase()]), size: variant.size.trim(), color: variant.color.trim(), priceOverridePaise: variant.priceOverridePaise };
      if (variant.id) { await ctx.db.patch('productVariants', variant.id, fields); variantIds.push(variant.id); }
      else variantIds.push(await ctx.db.insert('productVariants', { businessId, productId: id, ...fields }));
    }
    await ctx.db.patch('products', id, { matchingName: name.toLowerCase(), draft: { name, description, pricePaise, photoIds, variantIds }, revision: (product?.revision ?? 0) + 1, reviewedRevision: undefined, updatedAt: Date.now() });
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

async function publishSavedProduct(ctx: MutationCtx, businessId: Id<'businesses'>, productId: Id<'products'>, revision: number) {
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
}

export const publish = mutation({
  args: { businessId: v.id('businesses'), productId: v.id('products'), revision: v.number() },
  handler: async (ctx, { businessId, productId, revision }) => {
    await requireOwner(ctx, businessId);
    await publishSavedProduct(ctx, businessId, productId, revision);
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

const productRevision = v.object({ productId: v.id('products'), revision: v.number() });
type ProductRevision = { productId: Id<'products'>; revision: number };

async function checkedAssortment(ctx: MutationCtx, businessId: Id<'businesses'>, products: ProductRevision[]) {
  if (!products.length || products.length > 20 || new Set(products.map(p => p.productId)).size !== products.length) throw new ConvexError('Select between 1 and 20 distinct product drafts.');
  return Promise.all(products.map(async reference => {
    const product = await ownedProduct(ctx, businessId, reference.productId);
    if (product.revision !== reference.revision) throw new ConvexError('This product changed in another session. Clear the selection or reload before retrying.');
    const details = await draftDetails(ctx, businessId, reference.productId);
    await Promise.all(details.photoIds.map(id => ownedMedia(ctx, businessId, id)));
    return { product, details };
  }));
}

export const createPhotoDrafts = mutation({
  args: { businessId: v.id('businesses'), groups: v.array(v.object({ name: v.string(), photoIds: v.array(v.id('media')) })) },
  handler: async (ctx, { businessId, groups }) => {
    await requireOwner(ctx, businessId);
    if (!groups.length || groups.length > 20 || groups.reduce((n, g) => n + g.photoIds.length, 0) > 60) throw new ConvexError('Save between 1 and 20 groups, with up to 60 photos per batch.');
    for (const group of groups) {
      if (!group.name.trim() || group.name.trim().length > 120) throw new ConvexError('Give each photo group a product name up to 120 characters.');
      if (!group.photoIds.length || group.photoIds.length > 12 || new Set(group.photoIds).size !== group.photoIds.length) throw new ConvexError('Use between 1 and 12 distinct photos per product group.');
      await Promise.all(group.photoIds.map(id => ownedMedia(ctx, businessId, id)));
    }
    const created: ProductRevision[] = [];
    for (const group of groups) {
      const productId = await ctx.db.insert('products', { businessId, matchingName: group.name.trim().toLowerCase(), draft: { name: group.name.trim(), description: '', photoIds: group.photoIds, variantIds: [] }, revision: 1, isPublished: false, updatedAt: Date.now() });
      created.push({ productId, revision: 1 });
    }
    return created;
  },
});

export const applySharedDetails = mutation({
  args: { businessId: v.id('businesses'), products: v.array(productRevision), description: v.optional(v.string()), pricePaise: v.optional(v.union(v.number(), v.null())) },
  handler: async (ctx, { businessId, products, description, pricePaise }) => {
    await requireOwner(ctx, businessId);
    if (description === undefined && pricePaise === undefined) throw new ConvexError('Choose at least one shared field to apply.');
    if (description !== undefined && description.trim().length > 4000) throw new ConvexError('Use a description up to 4,000 characters.');
    if (pricePaise !== undefined && pricePaise !== null && (!Number.isSafeInteger(pricePaise) || pricePaise <= 0 || pricePaise > 100_000_000)) throw new ConvexError('Use positive INR prices with at most two decimals (maximum ₹10,00,000).');
    const drafts = await checkedAssortment(ctx, businessId, products);
    for (const { product } of drafts) await ctx.db.patch('products', product._id, {
      // Only explicitly selected fields change. Stable variant IDs, overrides, photos,
      // other draft fields and the complete published snapshot are retained.
      draft: { ...product.draft, ...(description !== undefined ? { description: description.trim() } : {}), ...(pricePaise !== undefined ? { pricePaise: pricePaise ?? undefined } : {}) },
      revision: product.revision + 1, reviewedRevision: undefined, updatedAt: Date.now(),
    });
    return drafts.map(({ product }) => ({ productId: product._id, revision: product.revision + 1 }));
  },
});

export const regroupPhotos = mutation({
  args: { businessId: v.id('businesses'), source: productRevision, target: v.optional(productRevision), newName: v.optional(v.string()), photoIds: v.array(v.id('media')) },
  handler: async (ctx, { businessId, source, target, newName, photoIds }) => {
    await requireOwner(ctx, businessId);
    if (target?.productId === source.productId) throw new ConvexError('Choose a different product group.');
    if (!photoIds.length || photoIds.length > 12 || new Set(photoIds).size !== photoIds.length) throw new ConvexError('Choose between 1 and 12 distinct photos to move.');
    if (target ? newName !== undefined : !newName?.trim() || newName.trim().length > 120) throw new ConvexError('Choose an existing destination or name a new product group (up to 120 characters).');
    const drafts = await checkedAssortment(ctx, businessId, target ? [source, target] : [source]);
    const from = drafts[0].product, to = drafts[1]?.product;
    for (const id of photoIds) {
      await ownedMedia(ctx, businessId, id);
      if (!from.draft.photoIds.includes(id)) throw new ConvexError('Move only photos currently in the source product draft.');
    }
    const targetPhotos = [...new Set([...(to?.draft.photoIds ?? []), ...photoIds])];
    if (targetPhotos.length > 12) throw new ConvexError('The destination can hold up to 12 distinct product photos.');
    await ctx.db.patch('products', from._id, { draft: { ...from.draft, photoIds: from.draft.photoIds.filter(id => !photoIds.includes(id)) }, revision: from.revision + 1, reviewedRevision: undefined, updatedAt: Date.now() });
    let targetId: Id<'products'>;
    if (to) {
      targetId = to._id;
      await ctx.db.patch('products', to._id, { draft: { ...to.draft, photoIds: targetPhotos }, revision: to.revision + 1, reviewedRevision: undefined, updatedAt: Date.now() });
    } else targetId = await ctx.db.insert('products', { businessId, matchingName: newName!.trim().toLowerCase(), draft: { name: newName!.trim(), description: '', photoIds: targetPhotos, variantIds: [] }, revision: 1, isPublished: false, updatedAt: Date.now() });
    return { source: await draftDetails(ctx, businessId, from._id), target: await draftDetails(ctx, businessId, targetId) };
  },
});

export const reviewMany = mutation({
  args: { businessId: v.id('businesses'), products: v.array(productRevision) },
  handler: async (ctx, { businessId, products }) => {
    await requireOwner(ctx, businessId);
    const drafts = await checkedAssortment(ctx, businessId, products);
    for (const { product } of drafts) await ctx.db.patch('products', product._id, { reviewedRevision: product.revision });
    return drafts.map(({ details }) => ({ ...details, problems: publicationProblems(details) }));
  },
});

export const publishMany = mutation({
  args: { businessId: v.id('businesses'), products: v.array(productRevision) },
  handler: async (ctx, { businessId, products }) => {
    await requireOwner(ctx, businessId);
    const drafts = await checkedAssortment(ctx, businessId, products);
    for (const { product } of drafts) if (product.reviewedRevision !== product.revision) throw new ConvexError('Review the current saved assortment before publishing.');
    let published = 0;
    for (const { product, details } of drafts) if (!publicationProblems(details).length) {
      await publishSavedProduct(ctx, businessId, product._id, product.revision);
      published++;
    }
    return { published, incomplete: drafts.length - published };
  },
});
