import { ConvexError } from 'convex/values';
import type { QueryCtx, MutationCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';
import { websiteMediaIds, type WebsiteDesign } from './siteContent';

// Call after authorizing the business. File references never confer ownership.
// Catalog drafts can reuse this same check and media IDs without exposing storage URLs.
export async function ownedMedia(ctx: QueryCtx | MutationCtx, businessId: Id<'businesses'>, mediaId: Id<'media'>) {
  const media = await ctx.db.get('media', mediaId);
  if (!media || media.businessId !== businessId) throw new ConvexError('This image is unavailable to this business.');
  return media;
}

export async function validateWebsiteMedia(ctx: QueryCtx | MutationCtx, businessId: Id<'businesses'>, design?: WebsiteDesign) {
  await Promise.all(websiteMediaIds(design).map(id => ownedMedia(ctx, businessId, id)));
}
