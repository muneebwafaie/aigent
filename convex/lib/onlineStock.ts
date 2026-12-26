import { ConvexError } from 'convex/values';
import type { QueryCtx, MutationCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';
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
