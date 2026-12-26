import { httpRouter } from 'convex/server';
import { httpAction } from './_generated/server';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { MAX_IMAGE_BYTES, imageTypes } from './media';

const http = httpRouter();
// Bearer authorization only; cookies and URL credentials are never used.
const headers = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
};
function response(body: BodyInit | null, status: number, extra?: Record<string, string>) {
  return new Response(body, { status, headers: { ...headers, ...extra } });
}

http.route({ path: '/media/upload', method: 'POST', handler: httpAction(async (ctx, request) => {
  if (!await ctx.auth.getUserIdentity()) return response('Sign in again.', 401);
  const businessId = new URL(request.url).searchParams.get('businessId') as Id<'businesses'> | null;
  if (!businessId) return response('A business is required.', 400);
  try { await ctx.runQuery(internal.media.authorizeUpload, { businessId }); }
  catch { return response('This workspace is unavailable to your account.', 403); }
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (!imageTypes.includes(contentType)) return response('Upload a PNG, JPEG or WebP image.', 415);
  if (Number(request.headers.get('content-length')) > MAX_IMAGE_BYTES) return response('Images must be no larger than 2 MB.', 413);
  // Bound the stream even when Content-Length is missing or dishonest.
  const reader = request.body?.getReader();
  if (!reader) return response('Choose an image.', 400);
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_IMAGE_BYTES) { await reader.cancel(); return response('Images must be no larger than 2 MB.', 413); }
    parts.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
  try {
    const mediaId = await ctx.runMutation(internal.media.store, { businessId, bytes: bytes.buffer, contentType });
    return response(JSON.stringify({ mediaId }), 201, { 'Content-Type': 'application/json' });
  } catch { return response('Upload failed. Use a PNG, JPEG or WebP image up to 2 MB and check owner access.', 400); }
}) });

for (const visibility of ['private', 'published'] as const) {
  http.route({ path: `/media/${visibility}`, method: 'GET', handler: httpAction(async (ctx, request) => {
    if (visibility === 'private' && !await ctx.auth.getUserIdentity()) return response('Sign in again.', 401);
    const params = new URL(request.url).searchParams;
    const businessId = params.get('businessId') as Id<'businesses'> | null;
    const mediaId = params.get('mediaId') as Id<'media'> | null;
    if (!businessId || !mediaId) return response('Image unavailable.', 404);
    try {
      const file = visibility === 'private'
        ? await ctx.runQuery(internal.media.privateFile, { businessId, mediaId })
        : await ctx.runQuery(internal.media.publishedFile, { businessId, mediaId, hostname: params.get('hostname') ?? '' });
      if (!file) return response('Image unavailable.', 404);
      const blob = await ctx.storage.get(file.storageId);
      if (!blob) return response('Image unavailable.', 404);
      return response(blob, 200, { 'Content-Type': file.contentType, 'Content-Disposition': 'inline' });
    } catch { return response('Image unavailable.', visibility === 'private' ? 403 : 404); }
  }) });
}
for (const path of ['/media/upload', '/media/private', '/media/published']) {
  http.route({ path, method: 'OPTIONS', handler: httpAction(async () => response(null, 204)) });
}
export default http;
