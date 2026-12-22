import { ConvexError } from 'convex/values';
import type { QueryCtx, MutationCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';

type Context = QueryCtx | MutationCtx;
export async function requireIdentity(ctx: Context) {
  const verified = await ctx.auth.getUserIdentity();
  if (!verified) throw new ConvexError({ code: 'UNAUTHENTICATED', message: 'Sign in again to continue.' });
  return ctx.db.query('identities').withIndex('by_provider', q =>
    q.eq('issuer', verified.issuer).eq('subject', verified.subject)).unique();
}

export async function requireOwner(ctx: Context, businessId: Id<'businesses'>) {
  const identity = await requireIdentity(ctx);
  const membership = identity && await ctx.db.query('memberships')
    .withIndex('by_business_identity', q => q.eq('businessId', businessId).eq('identityId', identity._id)).unique();
  if (!membership?.active || membership.role !== 'owner') {
    throw new ConvexError({ code: 'FORBIDDEN', message: 'This workspace is unavailable to your account.' });
  }
  const business = await ctx.db.get(businessId);
  if (!business) throw new ConvexError({ code: 'FORBIDDEN', message: 'This workspace is unavailable to your account.' });
  return business;
}
