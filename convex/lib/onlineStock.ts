import { ConvexError } from 'convex/values';
import type { QueryCtx, MutationCtx } from '../_generated/server';
import type { Doc, Id } from '../_generated/dataModel';
import { requireIdentity, requireOwner } from './access';

type Context = QueryCtx | MutationCtx;
export type StockReference = { businessId: Id<'businesses'>; productId: Id<'products'>; variantId: Id<'productVariants'> };
export async function ownedStockVariant(ctx: Context, reference: StockReference) {
  const { businessId, productId, variantId } = reference;
  const product = await ctx.db.get('products', productId);
  if (!product || product.businessId !== businessId) throw new ConvexError('This product is unavailable to this business.');
  const variant = await ctx.db.get('productVariants', variantId);
  if (!variant || variant.businessId !== businessId || variant.productId !== productId) throw new ConvexError('This variant is unavailable to this product.');
  return { product, variant, active: product.draft.variantIds.includes(variantId) || !!(product.isPublished && product.published?.variants.some(v => v.id === variantId)) };
}

export async function onlineBalance(ctx: Context, reference: StockReference) {
  const balance = await ctx.db.query('onlineStockBalances').withIndex('by_variant', q => q.eq('variantId', reference.variantId)).unique();
  if (balance && (balance.businessId !== reference.businessId || balance.productId !== reference.productId)) throw new ConvexError('This allocation is unavailable to this product.');
  return balance;
}
export function balanceDetails(balance: { allocatedQuantity: number; committedQuantity: number; revision: number } | null) {
  const allocatedQuantity = balance?.allocatedQuantity ?? 0, committedQuantity = balance?.committedQuantity ?? 0;
  return { allocatedQuantity, committedQuantity, availableQuantity: allocatedQuantity - committedQuantity, revision: balance?.revision ?? 0, initialized: !!balance };
}

// Shared owner/import boundary: authenticate here, never write stock from catalog saves.
// A mutation calling this helper owns the atomic balance + movement transaction.
export async function adjustOnlineAllocation(ctx: MutationCtx, args: StockReference & {
  reason: 'opening' | 'restock' | 'damage' | 'correction'; quantity: number; note: string; operationId: string; expectedRevision: number;
}) {
  await requireOwner(ctx, args.businessId);
  const { active } = await ownedStockVariant(ctx, args);
  const note = args.note.trim();
  if (!Number.isSafeInteger(args.quantity) || args.quantity < 0) throw new ConvexError('Quantity must be a nonnegative safe integer.');
  if (!Number.isSafeInteger(args.expectedRevision) || args.expectedRevision < 0 || !/^[A-Za-z0-9:_-]{8,100}$/.test(args.operationId) || note.length > 500) throw new ConvexError('Use a valid stock revision, operation ID and a note up to 500 characters.');
  const previous = await ctx.db.query('onlineStockMovements').withIndex('by_business_operation', q => q.eq('businessId', args.businessId).eq('operationId', args.operationId)).unique();
  if (previous) {
    if (previous.productId !== args.productId || previous.variantId !== args.variantId || previous.reason !== args.reason || previous.quantity !== args.quantity || previous.note !== note || previous.expectedRevision !== args.expectedRevision) throw new ConvexError('This operation ID was already used for a different adjustment.');
    return balanceDetails({ allocatedQuantity: previous.allocatedAfter, committedQuantity: previous.committedAfter, revision: previous.revision });
  }
  if (!active) throw new ConvexError('This variant has been removed. Its stock history is retained; add it to the draft before adjusting.');
  const balance = await onlineBalance(ctx, args), before = balanceDetails(balance);
  if (before.revision !== args.expectedRevision) throw new ConvexError('Stock changed in another session. Review current stock before trying again.');
  if (args.reason === 'opening' ? !!balance : !balance) throw new ConvexError('Record an opening allocation once before other adjustments.');
  if ((args.reason === 'restock' || args.reason === 'damage') && args.quantity === 0) throw new ConvexError('Restock and damage quantities must be positive whole numbers.');
  if (args.reason === 'correction' && !note) throw new ConvexError('Explain the correction in a reason note.');
  const allocatedQuantity = args.reason === 'restock' ? before.allocatedQuantity + args.quantity
    : args.reason === 'damage' ? before.allocatedQuantity - args.quantity : args.quantity;
  const committedQuantity = before.committedQuantity;
  if (!Number.isSafeInteger(allocatedQuantity) || allocatedQuantity < 0) throw new ConvexError('The resulting allocation must be a nonnegative safe integer.');
  if (allocatedQuantity < committedQuantity) throw new ConvexError('Allocation cannot be less than stock already committed to accepted orders.');
  const revision = before.revision + 1;
  if (!Number.isSafeInteger(revision)) throw new ConvexError('Stock revision limit reached.');
  const { businessId, productId, variantId } = args;
  const fields = { businessId, productId, variantId, location: 'ONLINE' as const, allocatedQuantity, committedQuantity, revision };
  if (balance) await ctx.db.patch('onlineStockBalances', balance._id, fields);
  else await ctx.db.insert('onlineStockBalances', fields);
  const actor = await requireIdentity(ctx);
  if (!actor) throw new ConvexError('Sign in again to continue.');
  await ctx.db.insert('onlineStockMovements', { businessId, productId, variantId, location: 'ONLINE', actorId: actor._id,
    reason: args.reason, quantity: args.quantity, note, operationId: args.operationId, expectedRevision: args.expectedRevision, revision,
    allocatedBefore: before.allocatedQuantity, allocatedAfter: allocatedQuantity, committedBefore: committedQuantity, committedAfter: committedQuantity,
  });
  return balanceDetails(fields);
}

// Called only while transitioning a requested order. The enclosing mutation owns
// all line commitments, immutable movements and the order decision together.
export async function commitOrderStock(ctx: MutationCtx, order: Doc<'orders'>) {
  await requireOwner(ctx, order.businessId);
  const actor = await requireIdentity(ctx);
  if (!actor) throw new ConvexError('Sign in again to continue.');
  if (!order.items.length || order.items.length > 50 || new Set(order.items.map(item => item.variantId)).size !== order.items.length) throw new ConvexError('Invalid request lines. No units were committed.');
  const prepared = [];
  for (const item of order.items) {
    const reference = { businessId: order.businessId, productId: item.productId, variantId: item.variantId };
    await ownedStockVariant(ctx, reference);
    const balance = await onlineBalance(ctx, reference), before = balanceDetails(balance);
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || !balance || before.availableQuantity < item.quantity) throw new ConvexError('Not enough online stock for every requested line. Review stock or reject this request. No units were committed.');
    const revision = before.revision + 1, committedQuantity = before.committedQuantity + item.quantity;
    if (!Number.isSafeInteger(revision) || !Number.isSafeInteger(committedQuantity)) throw new ConvexError('Stock limit reached. No units were committed.');
    prepared.push({ reference, balance, before, quantity: item.quantity, revision, committedQuantity });
  }
  for (const { reference, balance, before, quantity, revision, committedQuantity } of prepared) {
    // This namespace cannot collide with a caller-supplied owner operation ID.
    const operationId = `order.accept/${order._id}/${reference.variantId}`;
    await ctx.db.patch('onlineStockBalances', balance._id, { committedQuantity, revision });
    await ctx.db.insert('onlineStockMovements', { ...reference, location: 'ONLINE', actorId: actor._id, orderId: order._id,
      reason: 'accepted_sale', quantity, note: `Accepted pickup request P-${order._id}`, operationId,
      expectedRevision: before.revision, revision, allocatedBefore: before.allocatedQuantity, allocatedAfter: before.allocatedQuantity,
      committedBefore: before.committedQuantity, committedAfter: committedQuantity });
  }
  return actor._id;
}

// The caller transitions this accepted order to fulfilled in this same mutation.
// Consume TOTAL and committed together: handing over sold units frees no stock.
export async function consumeOrderStock(ctx: MutationCtx, order: Doc<'orders'>) {
  await requireOwner(ctx, order.businessId);
  const actor = await requireIdentity(ctx);
  if (!actor) throw new ConvexError('Sign in again to continue.');
  if (order.acceptanceStatus !== 'accepted' || order.fulfillmentStatus !== 'unfulfilled') throw new ConvexError('Only an accepted, unfulfilled order can consume stock.');
  if (!order.items.length || order.items.length > 50 || new Set(order.items.map(item => item.variantId)).size !== order.items.length) throw new ConvexError('Invalid order lines. No stock was consumed.');
  const prepared = [];
  for (const item of order.items) {
    const reference = { businessId: order.businessId, productId: item.productId, variantId: item.variantId };
    await ownedStockVariant(ctx, reference);
    const balance = await onlineBalance(ctx, reference), before = balanceDetails(balance);
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1 || !balance || before.committedQuantity < item.quantity || before.allocatedQuantity < before.committedQuantity) throw new ConvexError('An order commitment is unavailable. No stock was consumed.');
    const revision = before.revision + 1;
    if (!Number.isSafeInteger(revision)) throw new ConvexError('Stock revision limit reached. No stock was consumed.');
    prepared.push({ reference, balance, before, quantity: item.quantity, revision });
  }
  for (const { reference, balance, before, quantity, revision } of prepared) {
    const allocatedQuantity = before.allocatedQuantity - quantity, committedQuantity = before.committedQuantity - quantity;
    await ctx.db.patch('onlineStockBalances', balance._id, { allocatedQuantity, committedQuantity, revision });
    await ctx.db.insert('onlineStockMovements', { ...reference, location: 'ONLINE', actorId: actor._id, orderId: order._id,
      reason: 'fulfilled_sale', quantity, note: `Fulfilled order P-${order._id}`, operationId: `order.fulfill/${order._id}/${reference.variantId}`,
      expectedRevision: before.revision, revision, allocatedBefore: before.allocatedQuantity, allocatedAfter: allocatedQuantity,
      committedBefore: before.committedQuantity, committedAfter: committedQuantity });
  }
  return actor._id;
}

// A confirmed cancellation releases commitments only. Fulfilled merchandise has
// already been consumed and must instead use an explicit sellable return action.
export async function releaseCancelledOrderStock(ctx: MutationCtx, order: Doc<'orders'>) {
  await requireOwner(ctx, order.businessId);
  const actor = await requireIdentity(ctx);
  if (!actor) throw new ConvexError('Sign in again to continue.');
  if (order.acceptanceStatus !== 'accepted' || order.fulfillmentStatus !== 'unfulfilled' || order.cancellationStatus !== 'requested') throw new ConvexError('Only accepted, unfulfilled cancellation requests can release commitments.');
  if (!order.items.length || order.items.length > 50 || new Set(order.items.map(item => item.variantId)).size !== order.items.length) throw new ConvexError('Invalid saved order lines. No stock was changed.');
  for (const item of order.items) {
    const reference = { businessId: order.businessId, productId: item.productId, variantId: item.variantId };
    await ownedStockVariant(ctx, reference);
    const balance = await onlineBalance(ctx, reference), before = balanceDetails(balance);
    if (!balance || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || before.committedQuantity < item.quantity || before.allocatedQuantity < before.committedQuantity || !Number.isSafeInteger(before.revision + 1)) throw new ConvexError('An order commitment is unavailable. No units were released.');
    const committedQuantity = before.committedQuantity - item.quantity, revision = before.revision + 1;
    await ctx.db.patch('onlineStockBalances', balance._id, { committedQuantity, revision });
    await ctx.db.insert('onlineStockMovements', { ...reference, location: 'ONLINE', actorId: actor._id, orderId: order._id,
      reason: 'cancellation_release', quantity: item.quantity, note: `Cancelled order P-${order._id}`, operationId: `order.cancel/${order._id}/${item.variantId}`,
      expectedRevision: before.revision, revision, allocatedBefore: before.allocatedQuantity, allocatedAfter: before.allocatedQuantity,
      committedBefore: before.committedQuantity, committedAfter: committedQuantity });
  }
}

// Restock is an explicit merchandise decision, independent of cancellation and
// money. The caller records the one full return restock in this transaction.
export async function restockReturnedOrderStock(ctx: MutationCtx, order: Doc<'orders'>) {
  await requireOwner(ctx, order.businessId);
  const actor = await requireIdentity(ctx);
  if (!actor) throw new ConvexError('Sign in again to continue.');
  if (order.acceptanceStatus !== 'accepted' || order.fulfillmentStatus !== 'fulfilled' || !order.returnApproval || order.returnRestock) throw new ConvexError('Approve a fulfilled merchandise return before restocking it once.');
  if (!order.items.length || order.items.length > 50 || new Set(order.items.map(item => item.variantId)).size !== order.items.length) throw new ConvexError('Invalid saved order lines. No stock was changed.');
  for (const item of order.items) {
    const reference = { businessId: order.businessId, productId: item.productId, variantId: item.variantId };
    await ownedStockVariant(ctx, reference);
    const balance = await onlineBalance(ctx, reference), before = balanceDetails(balance);
    const allocatedQuantity = before.allocatedQuantity + item.quantity, revision = before.revision + 1;
    if (!balance || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || !Number.isSafeInteger(allocatedQuantity) || !Number.isSafeInteger(revision) || before.allocatedQuantity < before.committedQuantity) throw new ConvexError('The returned allocation is invalid. No units were restocked.');
    await ctx.db.patch('onlineStockBalances', balance._id, { allocatedQuantity, revision });
    await ctx.db.insert('onlineStockMovements', { ...reference, location: 'ONLINE', actorId: actor._id, orderId: order._id,
      reason: 'sellable_return', quantity: item.quantity, note: `Sellable full return P-${order._id}`, operationId: `order.return/${order._id}/${item.variantId}`,
      expectedRevision: before.revision, revision, allocatedBefore: before.allocatedQuantity, allocatedAfter: allocatedQuantity,
      committedBefore: before.committedQuantity, committedAfter: before.committedQuantity });
  }
  return actor._id;
}
