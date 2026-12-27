import { ConvexError, v } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import { query, mutation, internalMutation, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireIdentity, requireOwner } from './lib/access';
import { hasPublishedCommerce } from './lib/catalogAccess';
import { balanceDetails, commitOrderStock, onlineBalance, ownedStockVariant } from './lib/onlineStock';
import { requestArgs } from './lib/orderSchema';
import { tokenDigest } from './lib/appointmentRules';

async function settingsFor(ctx: QueryCtx, businessId: Id<'businesses'>) {
  return ctx.db.query('orderSettings').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
}
async function publishedShop(ctx: QueryCtx, businessId: Id<'businesses'>, hostname: string) {
  if (!await hasPublishedCommerce(ctx, businessId, hostname)) return null;
  const business = await ctx.db.get('businesses', businessId);
  if (business?.pilotStatus !== 'active') return null;
  const site = await ctx.db.query('websites').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
  const settings = await settingsFor(ctx, businessId);
  return site?.published && settings?.whatsappPhone ? { site: site.published, settings } : null;
}
async function ownedOrder(ctx: QueryCtx, businessId: Id<'businesses'>, orderId: Id<'orders'>) {
  const order = await ctx.db.get('orders', orderId);
  if (!order || order.businessId !== businessId) throw new ConvexError('Order unavailable in this business.');
  return order;
}
// No token digests, retry signatures or internal business metadata leave this projection.
function orderView(order: Doc<'orders'>) {
  return { orderId: order._id, reference: `P-${order._id}`, source: order.source, acceptanceStatus: order.acceptanceStatus,
    fulfillmentStatus: order.fulfillmentStatus, paymentStatus: order.paymentStatus,
    acceptedAt: order.acceptedAt, rejectedAt: order.rejectedAt, rejectionReason: order.rejectionReason,
    businessName: order.businessName, businessContact: order.businessContact, whatsappPhone: order.whatsappPhone,
    currency: order.currency, items: order.items, subtotalPaise: order.subtotalPaise, pickupFeePaise: order.pickupFeePaise, totalPaise: order.totalPaise,
    shopperName: order.shopperName, phone: order.phone, pickup: order.pickup, submittedAt: order.submittedAt };
}
export const getSettings = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => { await requireOwner(ctx, businessId); const settings = await settingsFor(ctx, businessId);
    const existing = await ctx.db.query('orders').withIndex('by_business', q => q.eq('businessId', businessId)).first();
    return { whatsappPhone: settings?.whatsappPhone ?? '', pickupInstructions: settings?.pickupInstructions ?? '', hasRequests: !!existing }; },
});
export const saveSettings = mutation({
  args: { businessId: v.id('businesses'), whatsappPhone: v.string(), pickupInstructions: v.string() },
  handler: async (ctx, { businessId, whatsappPhone: input, pickupInstructions: inputInstructions }) => {
    await requireOwner(ctx, businessId);
    const whatsappPhone = input.trim().replace(/[\s()-]/g, ''), pickupInstructions = inputInstructions.trim();
    if (!/^\+[1-9]\d{7,14}$/.test(whatsappPhone) || !pickupInstructions || pickupInstructions.length > 1000) throw new ConvexError('Enter an international WhatsApp number beginning with + and pickup instructions up to 1,000 characters.');
    const existing = await settingsFor(ctx, businessId);
    const values = { businessId, whatsappPhone, pickupInstructions };
    if (existing) await ctx.db.replace('orderSettings', existing._id, values); else await ctx.db.insert('orderSettings', values);
  },
});
export const storefrontSettings = query({
  args: { businessId: v.id('businesses'), hostname: v.string() },
  handler: async (ctx, { businessId, hostname }) => { const shop = await publishedShop(ctx, businessId, hostname);
    return shop ? { pickupInstructions: shop.settings.pickupInstructions } : null; },
});
// A single serializable transaction saves the complete request. It never writes stock.
export const saveRequest = internalMutation({
  args: { ...requestArgs, tokenHash: v.string() },
  handler: async (ctx, { businessId, hostname, items: inputItems, shopperName: nameInput, phone: phoneInput, pickupArrangement: arrangementInput, tokenHash }) => {
    const shopperName = nameInput.trim(), phone = phoneInput.trim().replace(/[\s()-]/g, ''), pickupArrangement = arrangementInput.trim();
    if (!shopperName || shopperName.length > 120 || !/^\+?\d{7,15}$/.test(phone) || !pickupArrangement || pickupArrangement.length > 1000) throw new ConvexError('Enter your name, a phone number with 7–15 digits and a pickup arrangement up to 1,000 characters.');
    if (!inputItems.length || inputItems.length > 50 || new Set(inputItems.map(i => i.variantId)).size !== inputItems.length || inputItems.some(i => !Number.isSafeInteger(i.quantity) || i.quantity < 1 || i.quantity > 999 || !Number.isSafeInteger(i.expectedUnitPricePaise) || i.expectedUnitPricePaise < 1)) throw new ConvexError('Use 1–50 distinct variants with whole quantities from 1–999 and current prices.');
    const itemsInput = inputItems.map(i => ({ productId: i.productId, variantId: i.variantId, quantity: i.quantity, expectedUnitPricePaise: i.expectedUnitPricePaise })).sort((a, b) => a.variantId.localeCompare(b.variantId));
    const signature = JSON.stringify({ hostname, items: itemsInput, shopperName, phone, pickupArrangement });
    const previous = await ctx.db.query('orders').withIndex('by_business_submission', q => q.eq('businessId', businessId).eq('submissionHash', tokenHash)).unique();
    if (previous) {
      if (previous.submissionSignature !== signature) throw new ConvexError('This submission was already saved with different details. Open its private link or start a new request.');
      // Revocation/reissue also disables recovery with the previous submission secret.
      if (previous.tokenHash !== tokenHash) throw new ConvexError('This request was saved. Contact the retailer for a replacement private link.');
      return { orderId: previous._id };
    }
    const shop = await publishedShop(ctx, businessId, hostname);
    if (!shop) throw new ConvexError('Pickup requests are not available through this website.');
    const items: Doc<'orders'>['items'] = [];
    for (const input of itemsInput) {
      const { product } = await ownedStockVariant(ctx, { businessId, productId: input.productId, variantId: input.variantId });
      const variant = product.isPublished && product.published?.variants.find(v => v.id === input.variantId);
      if (!variant || !product.published || product.publishedRevision === undefined) throw new ConvexError('A selected variant is no longer published. Review your cart.');
      if (variant.pricePaise !== input.expectedUnitPricePaise) throw new ConvexError('A price changed. Remove that item and add it again at its current price.');
      const stock = balanceDetails(await onlineBalance(ctx, { businessId, productId: input.productId, variantId: input.variantId }));
      if (input.quantity > stock.availableQuantity) throw new ConvexError('A selected quantity is no longer available online. Review your cart.');
      items.push({ productId: input.productId, variantId: input.variantId, publishedRevision: product.publishedRevision, name: product.published.name, description: product.published.description,
        size: variant.size, color: variant.color, quantity: input.quantity, unitPricePaise: variant.pricePaise, lineTotalPaise: input.quantity * variant.pricePaise });
    }
    const subtotalPaise = items.reduce((sum, item) => sum + item.lineTotalPaise, 0);
    if (!Number.isSafeInteger(subtotalPaise)) throw new ConvexError('The request total is too large.');
    const orderId = await ctx.db.insert('orders', { businessId, source: 'website', acceptanceStatus: 'requested', fulfillmentStatus: 'unfulfilled', paymentStatus: 'unpaid',
      businessName: shop.site.title, businessContact: shop.site.contact, whatsappPhone: shop.settings.whatsappPhone, currency: 'INR', items,
      subtotalPaise, pickupFeePaise: 0, totalPaise: subtotalPaise, shopperName, phone,
      pickup: { method: 'pickup', instructions: shop.settings.pickupInstructions, arrangement: pickupArrangement }, submittedAt: Date.now(), submissionHash: tokenHash, submissionSignature: signature, tokenHash });
    return { orderId };
  },
});
export const ownerList = query({
  args: { businessId: v.id('businesses'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    const result = await ctx.db.query('orders').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').paginate(paginationOpts);
    return { ...result, page: result.page.map(order => ({ ...orderView(order), hasPrivateLink: !!order.tokenHash })) };
  },
});
export const privateView = query({
  args: { businessId: v.string(), orderId: v.string(), token: v.string() },
  handler: async (ctx, { businessId: inputBusiness, orderId: inputOrder, token }) => {
    const businessId = ctx.db.normalizeId('businesses', inputBusiness), orderId = ctx.db.normalizeId('orders', inputOrder);
    if (!businessId || !orderId || !/^[a-f0-9]{64}$/.test(token)) return null;
    const order = await ctx.db.get('orders', orderId);
    if (!order || order.businessId !== businessId || !order.tokenHash || await tokenDigest(token) !== order.tokenHash) return null;
    return orderView(order);
  },
});
export const revokeLink = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders') },
  handler: async (ctx, { businessId, orderId }) => { await requireOwner(ctx, businessId); await ownedOrder(ctx, businessId, orderId); await ctx.db.patch('orders', orderId, { tokenHash: undefined }); },
});
export const replaceLink = internalMutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), tokenHash: v.string() },
  handler: async (ctx, { businessId, orderId, tokenHash }) => { await requireOwner(ctx, businessId); await ownedOrder(ctx, businessId, orderId); await ctx.db.patch('orders', orderId, { tokenHash }); },
});

export const accept = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders') },
  handler: async (ctx, { businessId, orderId }) => {
    await requireOwner(ctx, businessId);
    const order = await ownedOrder(ctx, businessId, orderId);
    if (order.acceptanceStatus === 'rejected') throw new ConvexError('This request was rejected and cannot be accepted.');
    if (order.acceptanceStatus === 'accepted') {
      // Authorization and real references are checked even on completed retries.
      for (const item of order.items) await ownedStockVariant(ctx, { businessId, productId: item.productId, variantId: item.variantId });
      return { orderId, acceptanceStatus: 'accepted' as const, acceptedAt: order.acceptedAt };
    }
    const acceptedBy = await commitOrderStock(ctx, order), acceptedAt = Date.now();
    await ctx.db.patch('orders', orderId, { acceptanceStatus: 'accepted', acceptedAt, acceptedBy });
    return { orderId, acceptanceStatus: 'accepted' as const, acceptedAt };
  },
});
export const reject = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), reason: v.string() },
  handler: async (ctx, { businessId, orderId, reason: input }) => {
    await requireOwner(ctx, businessId);
    const order = await ownedOrder(ctx, businessId, orderId), reason = input.trim();
    if (order.acceptanceStatus === 'accepted') throw new ConvexError('This order is already accepted. Rejection cannot cancel accepted commitments.');
    if (!reason || reason.length > 500) throw new ConvexError('Explain the rejection in 1–500 characters. This reason is shown to the shopper.');
    if (order.acceptanceStatus === 'rejected') {
      if (order.rejectionReason !== reason) throw new ConvexError('This request was already rejected with a different reason.');
      return { orderId, acceptanceStatus: 'rejected' as const, rejectedAt: order.rejectedAt };
    }
    const actor = await requireIdentity(ctx);
    if (!actor) throw new ConvexError('Sign in again to continue.');
    const rejectedAt = Date.now();
    await ctx.db.patch('orders', orderId, { acceptanceStatus: 'rejected', rejectedAt, rejectedBy: actor._id, rejectionReason: reason });
    return { orderId, acceptanceStatus: 'rejected' as const, rejectedAt };
  },
});
