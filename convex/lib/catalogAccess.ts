import type { QueryCtx, MutationCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';
import { normalizeHostname } from './hostname';
import { capabilitySetup } from './capabilitySetup';

type Context = QueryCtx | MutationCtx;
export async function hasPublishedCommerce(ctx: Context, businessId: Id<'businesses'>, input?: string) {
  if (input !== undefined) {
    const hostname = normalizeHostname(input);
    if (!hostname) return false;
    const address = await ctx.db.query('hostnames').withIndex('by_hostname', q => q.eq('hostname', hostname)).unique();
    if (address?.businessId !== businessId) return false;
  }
  const website = await ctx.db.query('websites').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
  return !!website?.published && !!(await capabilitySetup(ctx, businessId))?.published?.commerce;
}

// A bounded indexed reference lookup, maintained atomically with catalog publication.
// Draft removal does not revoke a still-published image; republishing replaces references.
export async function isPublishedProductPhoto(ctx: Context, businessId: Id<'businesses'>, mediaId: Id<'media'>) {
  if (!await hasPublishedCommerce(ctx, businessId)) return false;
  const reference = await ctx.db.query('productPhotoReferences').withIndex('by_business_media', q => q.eq('businessId', businessId).eq('mediaId', mediaId)).first();
  if (!reference) return false;
  const product = await ctx.db.get('products', reference.productId);
  return product?.businessId === businessId && product.isPublished && !!product.published?.photoIds.includes(mediaId);
}
