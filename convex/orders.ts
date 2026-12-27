import { ConvexError, v } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import { query, mutation, internalMutation, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireIdentity, requireOwner } from './lib/access';
import { hasPublishedCommerce } from './lib/catalogAccess';
import { balanceDetails, commitOrderStock, consumeOrderStock, onlineBalance, ownedStockVariant } from './lib/onlineStock';
import { externalPaymentMethod, requestArgs } from './lib/orderSchema';
import { orderRefunds, returnQuantities, returnStatus, approvalUsage, moneyReviewVersion, moneyReviewOpen } from './lib/orderReturns';
import { assertOrderNotCancelled } from './lib/orderLifecycle';
import { tokenDigest } from './lib/appointmentRules';
import { snapshotDelivery, deliveryResolved, assertDeliveryResolved } from './lib/orderDelivery';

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
async function receiptFor(ctx: QueryCtx, order: Doc<'orders'>) {
  const receipt = await ctx.db.query('orderReceipts').withIndex('by_order', q => q.eq('orderId', order._id)).unique();
  if (receipt && receipt.businessId !== order.businessId) throw new ConvexError('Receipt unavailable in this business.');
  return receipt;
}
const refundFor = orderRefunds;
// No token digests, retry signatures, receipt notes or owner audit IDs leave this projection.
function orderView(order: Doc<'orders'>, receipt: Doc<'orderReceipts'> | null, refunds: Awaited<ReturnType<typeof orderRefunds>>) {
  const refund = refunds.rows[0] ?? null;
  return { orderId: order._id, reference: `P-${order._id}`, source: order.source, acceptanceStatus: order.acceptanceStatus,
    fulfillmentStatus: order.fulfillmentStatus, paymentStatus: order.paymentStatus,
    cancellationStatus: order.cancellationStatus ?? 'none', cancellationReason: order.cancellationReason, cancellationRequestedAt: order.cancellationRequestedAt,
    cancellationResolution: order.cancellationResolution, cancellationResolvedAt: order.cancellationResolvedAt,
    returnStatus: returnStatus(order), returnQuantities: returnQuantities(order),
    refundStatus: refunds.pendingPaise > 0 ? 'approved' : refunds.refundedPaise > 0 ? 'recorded' : 'none', refundedPaise: refunds.refundedPaise, netCollectedPaise: (receipt?.amountPaise ?? 0) - refunds.refundedPaise,
    refundablePaise: (receipt?.amountPaise ?? 0) - refunds.approvedPaise, pendingRefundPaise: refunds.pendingPaise,
    refunds: refunds.rows.map(row => ({ amountPaise: row.amountPaise, currency: row.currency, method: row.method, recordedAt: row.recordedAt })), refundsComplete: refunds.complete,
    refund: refund ? { amountPaise: refund.amountPaise, currency: refund.currency, method: refund.method, recordedAt: refund.recordedAt } : null,
    collectedPaise: receipt?.amountPaise ?? 0,
    outstandingPaise: order.acceptanceStatus === 'accepted' && order.cancellationStatus !== 'confirmed' && deliveryResolved(order) ? order.totalPaise - (receipt?.amountPaise ?? 0) : 0,
    receipt: receipt ? { amountPaise: receipt.amountPaise, currency: receipt.currency, method: receipt.method, recordedAt: receipt.recordedAt } : null,
    acceptedAt: order.acceptedAt, rejectedAt: order.rejectedAt, rejectionReason: order.rejectionReason, fulfilledAt: order.fulfilledAt,
    businessName: order.businessName, businessContact: order.businessContact, whatsappPhone: order.whatsappPhone,
    currency: order.currency, items: order.items, subtotalPaise: order.subtotalPaise, pickupFeePaise: order.pickupFeePaise, totalPaise: order.totalPaise,
    delivery: order.delivery ? { address: order.delivery.address, pinCode: order.delivery.pinCode, status: order.delivery.status, feePaise: order.delivery.feePaise,
      quoteId: order.delivery.quoteId, quoteReason: order.delivery.quoteReason, quotedAt: order.delivery.quotedAt, agreedAt: order.delivery.agreedAt } : null,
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
    if (existing) await ctx.db.patch('orderSettings', existing._id, values); else await ctx.db.insert('orderSettings', values);
  },
});
export const storefrontSettings = query({
  args: { businessId: v.id('businesses'), hostname: v.string() },
  handler: async (ctx, { businessId, hostname }) => { const shop = await publishedShop(ctx, businessId, hostname);
    return shop ? { pickupInstructions: shop.settings.pickupInstructions, delivery: shop.settings.delivery?.enabled ? shop.settings.delivery : null } : null; },
});
// A single serializable transaction saves the complete request. It never writes stock.
export const saveRequest = internalMutation({
  args: { ...requestArgs, tokenHash: v.string() },
  handler: async (ctx, { businessId, hostname, items: inputItems, shopperName: nameInput, phone: phoneInput, pickupArrangement: arrangementInput, delivery: deliveryInput, tokenHash }) => {
    const shopperName = nameInput.trim(), phone = phoneInput.trim().replace(/[\s()-]/g, ''), pickupArrangement = arrangementInput.trim();
    if (!shopperName || shopperName.length > 120 || !/^\+?\d{7,15}$/.test(phone) || (!deliveryInput && !pickupArrangement) || pickupArrangement.length > 1000) throw new ConvexError('Enter your name, a phone number with 7–15 digits and a pickup arrangement up to 1,000 characters.');
    if (!inputItems.length || inputItems.length > 50 || new Set(inputItems.map(i => i.variantId)).size !== inputItems.length || inputItems.some(i => !Number.isSafeInteger(i.quantity) || i.quantity < 1 || i.quantity > 999 || !Number.isSafeInteger(i.expectedUnitPricePaise) || i.expectedUnitPricePaise < 1)) throw new ConvexError('Use 1–50 distinct variants with whole quantities from 1–999 and current prices.');
    const itemsInput = inputItems.map(i => ({ productId: i.productId, variantId: i.variantId, quantity: i.quantity, expectedUnitPricePaise: i.expectedUnitPricePaise })).sort((a, b) => a.variantId.localeCompare(b.variantId));
    const signature = JSON.stringify({ hostname, items: itemsInput, shopperName, phone, pickupArrangement, ...(deliveryInput ? { delivery: { ...deliveryInput, address: deliveryInput.address.trim(), pinCode: deliveryInput.pinCode.trim() } } : {}) });
    const previous = await ctx.db.query('orders').withIndex('by_business_submission', q => q.eq('businessId', businessId).eq('submissionHash', tokenHash)).unique();
    if (previous) {
      if (previous.submissionSignature !== signature) throw new ConvexError('This submission was already saved with different details. Open its private link or start a new request.');
      // Revocation/reissue also disables recovery with the previous submission secret.
      if (previous.tokenHash !== tokenHash) throw new ConvexError('This request was saved. Contact the retailer for a replacement private link.');
      return { orderId: previous._id };
    }
    const shop = await publishedShop(ctx, businessId, hostname);
    if (!shop) throw new ConvexError('Pickup requests are not available through this website.');
    const delivery = snapshotDelivery(shop.settings.delivery, deliveryInput);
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
    const totalPaise = subtotalPaise + (delivery?.feePaise ?? 0);
    if (!Number.isSafeInteger(totalPaise)) throw new ConvexError('The request total is too large.');
    const orderId = await ctx.db.insert('orders', { workIndexed: true, returnWorkOpen: false, moneyReviewOpen: false, refundWorkOpen: false, cancellationMoneyWorkOpen: false, businessId, source: 'website', acceptanceStatus: 'requested', fulfillmentStatus: 'unfulfilled', paymentStatus: 'unpaid',
      businessName: shop.site.title, businessContact: shop.site.contact, whatsappPhone: shop.settings.whatsappPhone, currency: 'INR', items,
      subtotalPaise, pickupFeePaise: 0, totalPaise, shopperName, phone, ...(delivery ? { delivery } : {}),
      pickup: { method: 'pickup', instructions: shop.settings.pickupInstructions, arrangement: pickupArrangement }, submittedAt: Date.now(), submissionHash: tokenHash, submissionSignature: signature, tokenHash });
    return { orderId };
  },
});
async function ownerOrderView(ctx: QueryCtx, order: Doc<'orders'>) {
  const receipt = await receiptFor(ctx, order), refunds = await refundFor(ctx, order), refund = refunds.rows[0] ?? null;
  const moneyReviewAudit = await ctx.db.query('orderMoneyReviews').withIndex('by_order', q => q.eq('orderId', order._id)).order('desc').first();
  if (moneyReviewAudit && moneyReviewAudit.businessId !== order.businessId) throw new ConvexError('Money review unavailable in this business.');
  const usage = order.refundApproval ? await approvalUsage(ctx, order, order.refundApproval) : null;
  return { ...orderView(order, receipt, refunds), moneyReviewAudit, moneyReviewVersion: moneyReviewVersion(order), moneyReviewOpen: moneyReviewOpen(order), refundApprovalAudit: order.refundApproval && usage && usage.remainingPaise > 0 ? { ...order.refundApproval, recordedPaise: usage.recordedPaise, remainingPaise: usage.remainingPaise } : null, refundAudit: refund ? { refundId: refund._id, receiptId: refund.receiptId, actorId: refund.actorId, operationId: refund.operationId, reference: refund.reference, note: refund.note, approvedAt: refund.approvedAt, approvedBy: refund.approvedBy } : null, returnAudit: order.returnApproval ? { ...order.returnApproval, restock: order.returnRestock ?? null } : null, cancellationAudit: order.cancellationOperationId ? { actorId: order.cancellationResolvedBy, operationId: order.cancellationOperationId } : null, hasPrivateLink: !!order.tokenHash,
    receiptAudit: receipt ? { receiptId: receipt._id, actorId: receipt.actorId, reference: receipt.reference, note: receipt.note, operationId: receipt.operationId } : null };
}
export const ownerGet = query({
  args: { businessId: v.id('businesses'), orderId: v.id('orders') },
  handler: async (ctx, { businessId, orderId }) => {
    await requireOwner(ctx, businessId);
    return ownerOrderView(ctx, await ownedOrder(ctx, businessId, orderId));
  },
});
export const ownerList = query({
  args: { businessId: v.id('businesses'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    const result = await ctx.db.query('orders').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').paginate({ ...paginationOpts, numItems: Math.min(20, paginationOpts.numItems), maximumBytesRead: 1_000_000 });
    return { ...result, page: await Promise.all(result.page.map(async order => {
      return ownerOrderView(ctx, order);
    })) };
  },
});
export const privateView = query({
  args: { businessId: v.string(), orderId: v.string(), token: v.string() },
  handler: async (ctx, { businessId: inputBusiness, orderId: inputOrder, token }) => {
    const businessId = ctx.db.normalizeId('businesses', inputBusiness), orderId = ctx.db.normalizeId('orders', inputOrder);
    if (!businessId || !orderId || !/^[a-f0-9]{64}$/.test(token)) return null;
    const order = await ctx.db.get('orders', orderId);
    if (!order || order.businessId !== businessId || !order.tokenHash || await tokenDigest(token) !== order.tokenHash) return null;
    return orderView(order, await receiptFor(ctx, order), await refundFor(ctx, order));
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
    assertOrderNotCancelled(order);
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
    assertOrderNotCancelled(order);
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

export const fulfill = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders') },
  handler: async (ctx, { businessId, orderId }) => {
    await requireOwner(ctx, businessId);
    const order = await ownedOrder(ctx, businessId, orderId);
    assertOrderNotCancelled(order);
    if (order.acceptanceStatus !== 'accepted') throw new ConvexError('Accept this request before fulfilling it.');
    assertDeliveryResolved(order);
    // Actual references and owner authorization still apply to completed retries.
    for (const item of order.items) await ownedStockVariant(ctx, { businessId, productId: item.productId, variantId: item.variantId });
    if (order.fulfillmentStatus === 'fulfilled') return { orderId, fulfillmentStatus: 'fulfilled' as const, fulfilledAt: order.fulfilledAt };
    const fulfilledBy = await consumeOrderStock(ctx, order), fulfilledAt = Date.now();
    await ctx.db.patch('orders', orderId, { fulfillmentStatus: 'fulfilled', fulfilledAt, fulfilledBy });
    return { orderId, fulfillmentStatus: 'fulfilled' as const, fulfilledAt };
  },
});

// One full external receipt per order. No update/delete API: later refunds are
// separate records and cannot rewrite a collection or imply a stock transition.
export const recordReceipt = mutation({
  args: { businessId: v.id('businesses'), orderId: v.id('orders'), amountPaise: v.number(), method: externalPaymentMethod,
    reference: v.string(), note: v.string(), operationId: v.string() },
  handler: async (ctx, { businessId, orderId, amountPaise, method, reference: inputReference, note: inputNote, operationId }) => {
    await requireOwner(ctx, businessId);
    const order = await ownedOrder(ctx, businessId, orderId);
    assertOrderNotCancelled(order);
    for (const item of order.items) await ownedStockVariant(ctx, { businessId, productId: item.productId, variantId: item.variantId });
    const reference = inputReference.trim(), note = inputNote.trim();
    if (!Number.isSafeInteger(amountPaise) || amountPaise < 1 || !/^[A-Za-z0-9:_-]{8,100}$/.test(operationId) || reference.length > 120 || note.length > 500) throw new ConvexError('Use positive whole INR paise, a valid operation ID, a reference up to 120 characters and a note up to 500 characters.');
    const previous = await ctx.db.query('orderReceipts').withIndex('by_business_operation', q => q.eq('businessId', businessId).eq('operationId', operationId)).unique();
    if (previous) {
      if (previous.orderId !== orderId || previous.amountPaise !== amountPaise || previous.method !== method || previous.reference !== reference || previous.note !== note) throw new ConvexError('This operation ID was already used for a different receipt.');
      return { receiptId: previous._id, recordedAt: previous.recordedAt };
    }
    if (order.acceptanceStatus !== 'accepted') throw new ConvexError('Accept this request before recording an external payment.');
    assertDeliveryResolved(order);
    if (order.paymentStatus === 'paid' || await receiptFor(ctx, order)) throw new ConvexError('The full payment has already been recorded. Review the existing receipt.');
    if (!Number.isSafeInteger(order.totalPaise) || amountPaise !== order.totalPaise) throw new ConvexError('Record exactly the full outstanding order total in INR paise. Review the current amount; partial payments are not supported.');
    const actor = await requireIdentity(ctx);
    if (!actor) throw new ConvexError('Sign in again to continue.');
    const recordedAt = Date.now();
    const receiptId = await ctx.db.insert('orderReceipts', { businessId, orderId, source: order.source, currency: order.currency,
      amountPaise, method, reference, note, operationId, actorId: actor._id, recordedAt });
    await ctx.db.patch('orders', orderId, { paymentStatus: 'paid', moneyReviewOpen: moneyReviewOpen({ ...order, paymentStatus: 'paid' }) });
    return { receiptId, recordedAt };
  },
});
