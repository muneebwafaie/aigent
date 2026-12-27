import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { requireOwner } from './access';
import { ownedStockVariant } from './onlineStock';

export function assertOrderNotCancelled(order: Doc<'orders'>) {
  if (order.cancellationStatus === 'confirmed') throw new ConvexError('This order is cancelled. No further sale or delivery action is allowed.');
}
export async function ownedOrderForAdjustment(ctx: QueryCtx, businessId: Id<'businesses'>, orderId: Id<'orders'>) {
  await requireOwner(ctx, businessId);
  const order = await ctx.db.get('orders', orderId);
  if (!order || order.businessId !== businessId) throw new ConvexError('Order unavailable in this business.');
  for (const item of order.items) await ownedStockVariant(ctx, { businessId, productId: item.productId, variantId: item.variantId });
  return order;
}
