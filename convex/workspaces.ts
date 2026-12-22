import { query, mutation } from './_generated/server';
import { v, ConvexError } from 'convex/values';
import { requireIdentity, requireOwner } from './lib/access';

export const list = query({
  args: {}, handler: async ctx => {
    const identity = await requireIdentity(ctx);
    if (!identity) return [];
    const memberships = await ctx.db.query('memberships').withIndex('by_identity', q => q.eq('identityId', identity._id)).collect();
    const businesses = await Promise.all(memberships.filter(m => m.active && m.role === 'owner').map(m => ctx.db.get(m.businessId)));
    return businesses.filter(b => b !== null).map(b => ({ _id: b._id, name: b.name, pilotStatus: b.pilotStatus }));
  },
});
export const get = query({
  args: { businessId: v.id('businesses') },
  handler: (ctx, { businessId }) => requireOwner(ctx, businessId),
});
export const rename = mutation({
  args: { businessId: v.id('businesses'), name: v.string() },
  handler: async (ctx, { businessId, name }) => {
    await requireOwner(ctx, businessId);
    const clean = name.trim();
    if (!clean || clean.length > 120) throw new ConvexError({ code: 'INVALID_NAME', message: 'Enter a business name of 1–120 characters.' });
    await ctx.db.patch(businessId, { name: clean });
  },
});
