import { ConvexError, v } from 'convex/values';
import { mutation, query, type QueryCtx, type MutationCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireOwner } from './lib/access';
import { mappedAssortment, mappingValidator, importPrice, importTotal } from './lib/assortmentCsv';
import { adjustOnlineAllocation, balanceDetails, onlineBalance, ownedStockVariant } from './lib/onlineStock';
import { ownedMedia } from './lib/mediaAccess';

type Context = QueryCtx | MutationCtx;
type Row = Doc<'assortmentImports'>['rows'][number];
const normalize = (value: string) => value.trim().toLowerCase();
const options = (size: string, color: string) => JSON.stringify([normalize(size), normalize(color)]);
// Only legacy identities need preparation. Each call advances an indexed bounded
// batch; the upload UI continues until ready, independent of catalog size.
export const prepareMatching = mutation({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    await requireOwner(ctx, businessId);
    const products = await ctx.db.query('products').withIndex('by_business_name', q => q.eq('businessId', businessId).eq('matchingName', undefined)).take(100);
    for (const product of products) await ctx.db.patch('products', product._id, { matchingName: normalize(product.draft.name) });
    const variants = await ctx.db.query('productVariants').withIndex('by_business_options', q => q.eq('businessId', businessId).eq('matchingOptions', undefined)).take(100);
    for (const variant of variants) await ctx.db.patch('productVariants', variant._id, { matchingOptions: options(variant.size, variant.color) });
    return { done: products.length < 100 && variants.length < 100 };
  },
});
async function nameCandidates(ctx: Context, businessId: Id<'businesses'>, name: string) {
  if (await ctx.db.query('products').withIndex('by_business_name', q => q.eq('businessId', businessId).eq('matchingName', undefined)).first()) throw new ConvexError('Prepare existing matching identities before previewing name matches. Reopen the import upload.');
  // Two matches suffice to prove ambiguity. Never read an entire assortment.
  return ctx.db.query('products').withIndex('by_business_name', q => q.eq('businessId', businessId).eq('matchingName', normalize(name))).take(2);
}
async function matchingVersion(ctx: Context, businessId: Id<'businesses'>, rows: ReturnType<typeof mappedAssortment>) {
  const observations = [];
  for (const row of rows) {
    const productKey = await ctx.db.query('assortmentProductKeys').withIndex('by_business_key', q => q.eq('businessId', businessId).eq('key', row.product_key)).unique();
    const variantKey = await ctx.db.query('assortmentVariantKeys').withIndex('by_business_key', q => q.eq('businessId', businessId).eq('productKey', row.product_key).eq('key', row.variant_key)).unique();
    const productId = row.product_id ? ctx.db.normalizeId('products', row.product_id) : null;
    const variantId = row.variant_id ? ctx.db.normalizeId('productVariants', row.variant_id) : null;
    const variant = variantId ? await ctx.db.get('productVariants', variantId) : null;
    const target = productKey?.productId ?? productId ?? variant?.productId;
    const products = target ? [await ctx.db.get('products', target)] : await nameCandidates(ctx, businessId, row.name);
    observations.push([productKey?._id ?? null, variantKey?._id ?? null, products.map(p => p?.businessId === businessId ? [p._id, p.revision, p.publishedRevision ?? null] : null)]);
  }
  return JSON.stringify(observations);
}
async function stale(ctx: Context, batch: Doc<'assortmentImports'>) {
  if (await matchingVersion(ctx, batch.businessId, mappedAssortment(batch.csv, batch.mapping)) !== batch.catalogVersion) return true;
  for (const row of batch.rows) {
    if (row.variantId && row.productId && row.online_total && (row.kind === 'addition' || row.kind === 'match')) {
      const balance = await onlineBalance(ctx, { businessId: batch.businessId, productId: row.productId, variantId: row.variantId });
      if ((balance?.revision ?? 0) !== row.stock.revision) return true;
    }
  }
  return false;
}
async function ownedBatch(ctx: Context, businessId: Id<'businesses'>, importId: Id<'assortmentImports'>) {
  await requireOwner(ctx, businessId);
  const batch = await ctx.db.get('assortmentImports', importId);
  if (!batch || batch.businessId !== businessId) throw new ConvexError('Import unavailable.');
  return batch;
}

export const preview = mutation({
  args: { businessId: v.id('businesses'), csv: v.string(), mapping: mappingValidator },
  handler: async (ctx, { businessId, csv, mapping }) => {
    await requireOwner(ctx, businessId);
    const input = mappedAssortment(csv, mapping);
    const version = await matchingVersion(ctx, businessId, input);
    const rows: Row[] = [];
    const variantCache = new Map<string, Doc<'productVariants'>[]>();
    for (const { wrongColumns, ...source } of input) {
      const row: Row = { ...source, kind: 'invalid', reason: '', candidates: [], stock: balanceDetails(null) };
      rows.push(row);
      try {
        if (wrongColumns) throw new ConvexError('The number of cells must match the headers.');
        if (!row.product_key || row.product_key.length > 120 || !row.variant_key || row.variant_key.length > 120) throw new ConvexError('Supply stable product and variant keys of 1–120 characters.');
        if (!row.name || row.name.length > 120 || row.description.length > 4000 || !row.size || row.size.length > 80 || !row.color || row.color.length > 80) throw new ConvexError('Supply name, size and color within product editor limits.');
        importPrice(row.shared_price); if (row.price_override !== 'inherit') importPrice(row.price_override); importTotal(row.online_total);
        if (!['', 'add', 'update'].includes(row.intent)) throw new ConvexError('Intent must be blank, add or update.');
        const group = input.filter(other => other.product_key === row.product_key);
        if (group.some(other => ['name', 'description', 'shared_price', 'product_id'].some(field => other[field as 'name' | 'description' | 'shared_price' | 'product_id'] !== row[field as 'name' | 'description' | 'shared_price' | 'product_id']))) throw new ConvexError('Rows sharing a product key must agree on product name, description, shared price and product ID.');
        if (group.filter(other => other.variant_key === row.variant_key).length > 1 || group.filter(other => options(other.size, other.color) === options(row.size, row.color)).length > 1) throw new ConvexError('Duplicate variant key or size/color in this product. Correct the file.');
        const productBinding = await ctx.db.query('assortmentProductKeys').withIndex('by_business_key', q => q.eq('businessId', businessId).eq('key', row.product_key)).unique();
        const variantBinding = await ctx.db.query('assortmentVariantKeys').withIndex('by_business_key', q => q.eq('businessId', businessId).eq('productKey', row.product_key).eq('key', row.variant_key)).unique();
        const explicitProductId = row.product_id ? ctx.db.normalizeId('products', row.product_id) : null;
        const explicitVariantId = row.variant_id ? ctx.db.normalizeId('productVariants', row.variant_id) : null;
        const explicitProduct = explicitProductId ? await ctx.db.get('products', explicitProductId) : null;
        const explicitVariant = explicitVariantId ? await ctx.db.get('productVariants', explicitVariantId) : null;
        if (row.product_id && (!explicitProduct || explicitProduct.businessId !== businessId) || row.variant_id && (!explicitVariant || explicitVariant.businessId !== businessId)) throw new ConvexError('Product or variant reference unavailable to this business.');
        if (productBinding && explicitProductId && productBinding.productId !== explicitProductId || variantBinding && explicitVariantId && variantBinding.variantId !== explicitVariantId) throw new ConvexError('Reference conflicts with an accepted stable key.');
        let productId = productBinding?.productId ?? explicitProductId ?? explicitVariant?.productId;
        if (!productId) {
          const candidates = await nameCandidates(ctx, businessId, row.name);
          row.candidates = candidates.slice(0, 5).map(p => ({ productId: p._id, name: p.draft.name }));
          if (candidates.length > 1) { row.kind = 'ambiguous'; row.reason = 'Several products share this name. Correct the CSV with an explicit product ID.'; continue; }
          productId = candidates[0]?._id;
        }
        const product = productId ? await ctx.db.get('products', productId) : null;
        if (productId && (!product || product.businessId !== businessId)) throw new ConvexError('Product reference unavailable to this business.');
        if (explicitVariant && explicitVariant.productId !== productId || variantBinding && variantBinding.productId !== productId) throw new ConvexError('Variant reference is unavailable to this product.');
        row.productId = productId ?? undefined;
        let variantId = variantBinding?.variantId ?? explicitVariantId ?? undefined;
        if (product) {
          if (!variantCache.has(product._id)) {
            const variants = await Promise.all(product.draft.variantIds.map(id => ctx.db.get('productVariants', id)));
            if (variants.some(v => !v || v.businessId !== businessId || v.productId !== product._id)) throw new ConvexError('Variant reference unavailable to this product.');
            variantCache.set(product._id, variants.filter((v): v is Doc<'productVariants'> => !!v));
          }
          if (!variantId) {
            const legacy = await ctx.db.query('productVariants').withIndex('by_product_options', q => q.eq('productId', product._id).eq('matchingOptions', undefined)).first();
            if (legacy) throw new ConvexError('Prepare existing matching identities before matching retained options. Reopen the import upload.');
            const candidates = await ctx.db.query('productVariants').withIndex('by_product_options', q => q.eq('productId', product._id).eq('matchingOptions', options(row.size, row.color))).take(2);
            if (candidates.length > 1) { row.kind = 'ambiguous'; row.reason = 'Several retained variants share these options. Supply an explicit variant ID.'; continue; }
            variantId = candidates[0]?._id;
          }
          const variant = variantId ? await ctx.db.get('productVariants', variantId) : null;
          if (variantId && (!variant || variant.businessId !== businessId || variant.productId !== product._id)) throw new ConvexError('Variant reference is unavailable to this product.');
          if (variantId && variantCache.get(product._id)!.some(v => v._id !== variantId && product.draft.variantIds.includes(v._id) && options(v.size, v.color) === options(row.size, row.color))) throw new ConvexError('Size/color conflicts with another draft variant. Correct the file.');
          if ((!variantId || !product.draft.variantIds.includes(variantId)) && product.draft.variantIds.length >= 100) throw new ConvexError('A product supports up to 100 draft variants. Edit its draft before adding another.');
          await Promise.all(product.draft.photoIds.map(id => ownedMedia(ctx, businessId, id)));
          row.current = { name: product.draft.name, description: product.draft.description, pricePaise: product.draft.pricePaise, photoCount: product.draft.photoIds.length, size: variant?.size ?? '', color: variant?.color ?? '', priceOverridePaise: variant?.priceOverridePaise };
          row.variantId = variantId;
          if (variantId) row.stock = balanceDetails(await onlineBalance(ctx, { businessId, productId: product._id, variantId }));
        }
        if (row.intent === 'update' && !variantId) { row.kind = 'unmatched'; row.reason = 'Update requested but no existing variant matches. Correct the keys/IDs or explicitly use an addition.'; continue; }
        if (row.intent === 'add' && variantId) throw new ConvexError('Add intent conflicts with an existing variant. Review as an update.');
        if (row.online_total && importTotal(row.online_total)! < row.stock.committedQuantity) throw new ConvexError('Online total cannot be below stock committed to accepted orders.');
        row.kind = variantId ? 'match' : 'addition';
        row.reason = variantBinding ? 'Accepted stable keys identify this variant.' : variantId ? 'Existing product and variant proposed. Review the current values before updating.' : product ? 'New variant in an existing product; all other variants and photos are retained.' : 'New private product and variant.';
        if (variantId && product && !product.draft.variantIds.includes(variantId)) row.reason += ' This retained variant will be restored to the draft.';
      } catch (error) {
        row.kind = 'invalid'; row.reason = error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Invalid row.';
        // Invalid references must not expose another business's records.
        row.productId = undefined; row.variantId = undefined; row.current = undefined; row.candidates = [];
      }
    }
    // No two source identities may silently overwrite the same stable record.
    for (const row of rows) {
      if (row.productId && rows.some(other => other !== row && other.productId === row.productId && other.product_key !== row.product_key) || row.productId && rows.some(other => other !== row && other.product_key === row.product_key && other.productId && other.productId !== row.productId) || row.variantId && rows.some(other => other !== row && other.variantId === row.variantId)) {
        row.kind = 'invalid'; row.reason = 'Several rows or product keys target the same record. Correct the file.';
      }
    }
    return ctx.db.insert('assortmentImports', { businessId, csv, mapping, catalogVersion: version, rows });
  },
});

export const get = query({
  args: { businessId: v.id('businesses'), importId: v.id('assortmentImports') },
  handler: async (ctx, { businessId, importId }) => {
    const batch = await ownedBatch(ctx, businessId, importId);
    return { ...batch, stale: !batch.result && await stale(ctx, batch) };
  },
});

export const apply = mutation({
  args: { businessId: v.id('businesses'), importId: v.id('assortmentImports'), decisions: v.array(v.object({ row: v.number(), action: v.union(v.literal('apply'), v.literal('skip')), stockReviewed: v.boolean() })) },
  handler: async (ctx, { businessId, importId, decisions }) => {
    const batch = await ownedBatch(ctx, businessId, importId);
    if (decisions.length !== batch.rows.length || new Set(decisions.map(d => d.row)).size !== decisions.length || decisions.some(d => !batch.rows.some(row => row.row === d.row))) throw new ConvexError('Review each row exactly once.');
    const signature = JSON.stringify([...decisions].sort((a, b) => a.row - b.row).map(d => ({ row: d.row, action: d.action, stockReviewed: d.stockReviewed })));
    if (batch.result) {
      if (batch.decisions !== signature) throw new ConvexError('This preview was already applied with different decisions.');
      return batch.result;
    }
    if (await stale(ctx, batch)) throw new ConvexError('Catalog or stock changed. Refresh preview and review every decision again.');
    const result = { applied: 0, skipped: batch.rows.length };
    const targets = new Map<string, Id<'products'>>();
    for (const row of batch.rows) {
      const decision = decisions.find(d => d.row === row.row)!;
      if (decision.action === 'skip') { if (decision.stockReviewed) throw new ConvexError('A skipped row cannot change stock.'); continue; }
      if (row.kind !== 'addition' && row.kind !== 'match') throw new ConvexError('Choose a permitted action. Correct unresolved rows before applying them.');
      if (decision.stockReviewed && !row.online_total) throw new ConvexError('No online total was supplied for this row.');
      let productId = targets.get(row.product_key) ?? row.productId;
      let product = productId ? await ctx.db.get('products', productId) : null;
      if (productId && (!product || product.businessId !== businessId)) throw new ConvexError('Product unavailable.');
      const productBinding = await ctx.db.query('assortmentProductKeys').withIndex('by_business_key', q => q.eq('businessId', businessId).eq('key', row.product_key)).unique();
      if (productBinding && productBinding.productId !== productId) throw new ConvexError('Stable product key changed. Refresh preview.');
      if (!productId) {
        productId = await ctx.db.insert('products', { businessId, draft: { name: '', description: '', photoIds: [], variantIds: [] }, revision: 0, updatedAt: Date.now(), isPublished: false });
        product = await ctx.db.get('products', productId);
      }
      targets.set(row.product_key, productId);
      if (!productBinding) await ctx.db.insert('assortmentProductKeys', { businessId, key: row.product_key, productId });
      await Promise.all(product!.draft.photoIds.map(id => ownedMedia(ctx, businessId, id)));
      const retainedVariants: Doc<'productVariants'>[] = [];
      for (const id of product!.draft.variantIds) {
        const retained = await ctx.db.get('productVariants', id);
        if (!retained || retained.businessId !== businessId || retained.productId !== productId) throw new ConvexError('Variant reference unavailable to this product.');
        retainedVariants.push(retained);
      }
      let variantId = row.variantId;
      const variantBinding = await ctx.db.query('assortmentVariantKeys').withIndex('by_business_key', q => q.eq('businessId', businessId).eq('productKey', row.product_key).eq('key', row.variant_key)).unique();
      if (variantBinding && (variantBinding.productId !== productId || variantBinding.variantId !== variantId)) throw new ConvexError('Stable variant key changed. Refresh preview.');
      const variant = variantId ? (await ownedStockVariant(ctx, { businessId, productId, variantId })).variant : null;
      const fields = { matchingOptions: options(row.size, row.color), size: row.size, color: row.color, priceOverridePaise: row.price_override === 'inherit' ? undefined : importPrice(row.price_override) ?? variant?.priceOverridePaise };
      // Reject a rename that collides with a retained draft option, including an unmentioned row.
      if (retainedVariants.some(other => other._id !== variantId && options(other.size, other.color) === options(fields.size, fields.color))) throw new ConvexError('Size/color conflicts with another draft variant. Correct the file.');
      if (variantId) await ctx.db.patch('productVariants', variantId, fields);
      else variantId = await ctx.db.insert('productVariants', { businessId, productId, ...fields });
      if (!variantBinding) await ctx.db.insert('assortmentVariantKeys', { businessId, productKey: row.product_key, key: row.variant_key, productId, variantId });
      const variantIds = product!.draft.variantIds.includes(variantId) ? product!.draft.variantIds : [...product!.draft.variantIds, variantId];
      if (variantIds.length > 100) throw new ConvexError('A product supports up to 100 draft variants. Split the product or edit its draft.');
      await ctx.db.patch('products', productId, {
        matchingName: normalize(row.name), draft: { ...product!.draft, name: row.name, description: row.description || product!.draft.description, pricePaise: importPrice(row.shared_price) ?? product!.draft.pricePaise, variantIds },
        revision: product!.revision + 1, reviewedRevision: undefined, updatedAt: Date.now(),
      });
      if (decision.stockReviewed) await adjustOnlineAllocation(ctx, {
        businessId, productId, variantId, reason: row.stock.initialized ? 'correction' : 'opening',
        quantity: importTotal(row.online_total)!, note: `Reviewed spreadsheet TOTAL ONLINE allocation, row ${row.row}.`,
        expectedRevision: row.stock.revision, operationId: `import:${importId}:${row.row}`,
      });
      result.applied++; result.skipped--;
    }
    await ctx.db.patch('assortmentImports', importId, { decisions: signature, result });
    return result;
  },
});
