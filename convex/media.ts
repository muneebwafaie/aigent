import { internalMutation, internalQuery } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { requireOwner } from './lib/access';
import { ownedMedia } from './lib/mediaAccess';
import { normalizeHostname } from './lib/hostname';
import { websiteMediaIds } from './lib/siteContent';
import { isPublishedProductPhoto } from './lib/catalogAccess';

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];

function validateImage(bytes: Uint8Array, contentType: string) {
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  const png = starts(137, 80, 78, 71, 13, 10, 26, 10);
  const jpeg = starts(255, 216, 255);
  const webp = starts(82, 73, 70, 70) && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80;
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new ConvexError('Images must be between 1 byte and 2 MB.');
  if (!(contentType === 'image/png' && png || contentType === 'image/jpeg' && jpeg || contentType === 'image/webp' && webp)) {
    throw new ConvexError('Upload a PNG, JPEG or WebP image with matching file contents.');
  }
}

export const authorizeUpload = internalQuery({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => { await requireOwner(ctx, businessId); },
});

// File and ownership commit atomically. No browser can claim an arbitrary storage ID,
// and membership is checked again after receiving the body.
export const store = internalMutation({
  args: { businessId: v.id('businesses'), bytes: v.bytes(), contentType: v.string() },
  handler: async (ctx, { businessId, bytes, contentType }) => {
    await requireOwner(ctx, businessId);
    validateImage(new Uint8Array(bytes), contentType);
    const storageId = await ctx.storage.store(new Blob([bytes], { type: contentType }));
    return ctx.db.insert('media', { businessId, storageId, contentType, size: bytes.byteLength });
  },
});

export const privateFile = internalQuery({
  args: { businessId: v.id('businesses'), mediaId: v.id('media') },
  handler: async (ctx, { businessId, mediaId }) => {
    await requireOwner(ctx, businessId);
    return ownedMedia(ctx, businessId, mediaId);
  },
});

export const publishedFile = internalQuery({
  args: { businessId: v.id('businesses'), mediaId: v.id('media'), hostname: v.string() },
  handler: async (ctx, { businessId, mediaId, hostname: input }) => {
    const hostname = normalizeHostname(input);
    if (!hostname) return null;
    const address = await ctx.db.query('hostnames').withIndex('by_hostname', q => q.eq('hostname', hostname)).unique();
    if (address?.businessId !== businessId) return null;
    const website = await ctx.db.query('websites').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    if (!websiteMediaIds(website?.published?.design).includes(mediaId) && !await isPublishedProductPhoto(ctx, businessId, mediaId)) return null;
    return ownedMedia(ctx, businessId, mediaId);
  },
});
