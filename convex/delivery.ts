import { ConvexError, v } from 'convex/values';
import { mutation, query, type QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { paginationOptsValidator } from 'convex/server';
import { requireOwner, requireIdentity } from './lib/access';
import { defaultDelivery } from './lib/orderDelivery';
import { ownedStockVariant } from './lib/onlineStock';
import { tokenDigest } from './lib/appointmentRules';
import { assertOrderNotCancelled } from './lib/orderLifecycle';

async function ownedOrder(ctx: QueryCtx, businessId: Id<'businesses'>, orderId: Id<'orders'>) {
  await requireOwner(ctx, businessId);
  const order = await ctx.db.get('orders', orderId);
  if (!order || order.businessId !== businessId) throw new ConvexError('Order unavailable in this business.');
  for (const item of order.items) await ownedStockVariant(ctx, { businessId, productId: item.productId, variantId: item.variantId });
  return order;
}

export const getSettings = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    await requireOwner(ctx, businessId);
    const settings = await ctx.db.query('orderSettings').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    return settings?.delivery ?? defaultDelivery;
  },
});

export const offerQuote = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), expectedQuoteId: v.union(v.id('orderDeliveryQuotes'), v.null()), feePaise: v.number(), reason: v.string(), operationId: v.string() },
  handler: async (ctx, { businessId, orderId, expectedQuoteId, feePaise, reason: inputReason, operationId }) => {
    const order = await ownedOrder(ctx, businessId, orderId), reason = inputReason.trim();
    assertOrderNotCancelled(order);
    if (!Number.isSafeInteger(feePaise) || feePaise < 0 || feePaise > 100_000_000 || !reason || reason.length > 500 || !/^[A-Za-z0-9:_-]{8,100}$/.test(operationId)) throw new ConvexError('Use a delivery fee from ₹0 to ₹10,00,000 in whole paise, an explanation of 1–500 characters and a valid operation ID.');
    const previous = await ctx.db.query('orderDeliveryQuotes').withIndex('by_business_operation', q => q.eq('businessId', businessId).eq('operationId', operationId)).unique();
    if (previous) {
      if (previous.orderId !== orderId || previous.expectedQuoteId !== expectedQuoteId || previous.feePaise !== feePaise || previous.reason !== reason) throw new ConvexError('This operation ID was already used for a different delivery quote.');
      return { quoteId: previous._id, quotedAt: previous.quotedAt };
    }
    const delivery = order.delivery;
    if (!delivery || delivery.status === 'standard' || delivery.status === 'agreed') throw new ConvexError('The pickup or agreed delivery fee is final.');
    if (order.acceptanceStatus === 'rejected' || order.fulfillmentStatus === 'fulfilled' || order.paymentStatus === 'paid' || await ctx.db.query('orderReceipts').withIndex('by_order', q => q.eq('orderId', orderId)).first()) throw new ConvexError('A rejected, fulfilled or receipted order cannot be requoted.');
    if ((delivery.quoteId ?? null) !== expectedQuoteId) throw new ConvexError('The delivery quote changed. Review the current quote before offering another.');
    const actor = await requireIdentity(ctx);
    if (!actor) throw new ConvexError('Sign in again to continue.');
    const totalPaise = order.subtotalPaise + feePaise, quotedAt = Date.now();
    if (!Number.isSafeInteger(totalPaise)) throw new ConvexError('The quoted order total is too large.');
    const quoteId = await ctx.db.insert('orderDeliveryQuotes', { businessId, orderId, expectedQuoteId, feePaise, subtotalPaise: order.subtotalPaise,
      totalPaise, currency: order.currency, reason, quotedBy: actor._id, quotedAt, operationId });
    await ctx.db.patch('orders', orderId, { totalPaise, delivery: { ...delivery, status: 'quoted', feePaise, quoteId, quoteReason: reason, quotedAt } });
    return { quoteId, quotedAt };
  },
});

export const agree = mutation({
  // Strings let malformed/foreign private references fail without echoing access credentials.
  args: { businessId: v.string(), orderId: v.string(), token: v.string(), quoteId: v.string() },
  handler: async (ctx, { businessId: inputBusiness, orderId: inputOrder, token, quoteId: inputQuote }) => {
    const businessId = ctx.db.normalizeId('businesses', inputBusiness), orderId = ctx.db.normalizeId('orders', inputOrder);
    if (!businessId || !orderId || !/^[a-f0-9]{64}$/.test(token)) throw new ConvexError('Order link unavailable.');
    const order = await ctx.db.get('orders', orderId);
    if (!order || order.businessId !== businessId || !order.tokenHash || await tokenDigest(token) !== order.tokenHash) throw new ConvexError('Order link unavailable.');
    assertOrderNotCancelled(order);
    const quoteId = ctx.db.normalizeId('orderDeliveryQuotes', inputQuote), delivery = order.delivery;
    if (!quoteId || !delivery || delivery.quoteId !== quoteId) throw new ConvexError('The delivery quote changed. Review the current quote before agreeing.');
    const quote = await ctx.db.get('orderDeliveryQuotes', quoteId);
    if (!quote || quote.businessId !== businessId || quote.orderId !== orderId) throw new ConvexError('Current quote unavailable.');
    if (order.acceptanceStatus === 'rejected') throw new ConvexError('This request was rejected. Contact the retailer.');
    const previous = await ctx.db.query('orderDeliveryAgreements').withIndex('by_quote', q => q.eq('quoteId', quoteId)).unique();
    if (previous) {
      if (previous.businessId !== businessId || previous.orderId !== orderId) throw new ConvexError('Current quote unavailable.');
      return { agreedAt: previous.agreedAt };
    }
    if (delivery.status !== 'quoted' || order.fulfillmentStatus === 'fulfilled' || order.paymentStatus === 'paid' || await ctx.db.query('orderReceipts').withIndex('by_order', q => q.eq('orderId', orderId)).first()) throw new ConvexError('This delivery fee is already final.');
    if (quote.totalPaise !== order.totalPaise || quote.subtotalPaise !== order.subtotalPaise || quote.feePaise !== delivery.feePaise) throw new ConvexError('Current quote unavailable.');
    const agreedAt = Date.now();
    await ctx.db.insert('orderDeliveryAgreements', { businessId, orderId, quoteId, agreedAt, via: 'private_link' });
    await ctx.db.patch('orders', orderId, { delivery: { ...delivery, status: 'agreed', agreedAt } });
    return { agreedAt };
  },
});

export const history = query({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, orderId, paginationOpts }) => {
    await ownedOrder(ctx, businessId, orderId);
    const result = await ctx.db.query('orderDeliveryQuotes').withIndex('by_order', q => q.eq('orderId', orderId)).order('desc').paginate(paginationOpts);
    return { ...result, page: await Promise.all(result.page.map(async quote => {
      if (quote.businessId !== businessId) throw new ConvexError('Quote unavailable in this business.');
      const agreement = await ctx.db.query('orderDeliveryAgreements').withIndex('by_quote', q => q.eq('quoteId', quote._id)).unique();
      if (agreement && (agreement.businessId !== businessId || agreement.orderId !== orderId)) throw new ConvexError('Agreement unavailable in this business.');
      return { quoteId: quote._id, feePaise: quote.feePaise, subtotalPaise: quote.subtotalPaise, totalPaise: quote.totalPaise, currency: quote.currency,
        reason: quote.reason, quotedBy: quote.quotedBy, quotedAt: quote.quotedAt, operationId: quote.operationId, agreedAt: agreement?.agreedAt };
    })) };
  },
});
export const saveSettings = mutation({
  args: { businessId: v.id('businesses'), enabled: v.boolean(), pinCodes: v.array(v.string()), feePaise: v.number() },
  handler: async (ctx, { businessId, enabled, pinCodes: inputCodes, feePaise }) => {
    await requireOwner(ctx, businessId);
    const pinCodes = [...new Set(inputCodes.map(code => code.trim()))].sort();
    if (inputCodes.length > 100 || pinCodes.some(code => !/^[1-9]\d{5}$/.test(code)) || !Number.isSafeInteger(feePaise) || feePaise < 0 || feePaise > 100_000_000) throw new ConvexError('Use up to 100 six-digit Indian PIN codes and a fee from ₹0 to ₹10,00,000 in whole paise.');
    const settings = await ctx.db.query('orderSettings').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    if (!settings) throw new ConvexError('Save the retailer WhatsApp number and pickup instructions first.');
    await ctx.db.patch('orderSettings', settings._id, { delivery: { enabled, pinCodes, feePaise } });
  },
});
