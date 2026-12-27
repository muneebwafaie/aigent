import { internalMutation } from './_generated/server';
import { v, ConvexError } from 'convex/values';

// Only deployment operators can invoke these via the authenticated Convex CLI.
// No public signup, email matching, or browser-triggered provisioning.
export const provision = internalMutation({
  args: { provisioningKey: v.string(), name: v.string(), issuer: v.string(), subject: v.string() },
  handler: async (ctx, args) => {
    const name = args.name.trim();
    if (!name || name.length > 120 || !args.provisioningKey.trim() || !args.subject.trim() || !args.issuer.startsWith('https://')) {
      throw new ConvexError('Supply a name, provisioning key and verified HTTPS issuer/subject.');
    }
    const existing = await ctx.db.query('businesses').withIndex('by_provisioning_key', q => q.eq('provisioningKey', args.provisioningKey)).unique();
    if (existing) {
      const identity = await ctx.db.query('identities').withIndex('by_provider', q => q.eq('issuer', args.issuer).eq('subject', args.subject)).unique();
      const membership = identity && await ctx.db.query('memberships').withIndex('by_business_identity', q => q.eq('businessId', existing._id).eq('identityId', identity._id)).unique();
      if (!membership) throw new ConvexError('Provisioning key already belongs to another owner.');
      return existing._id;
    }
    let identityId = (await ctx.db.query('identities').withIndex('by_provider', q => q.eq('issuer', args.issuer).eq('subject', args.subject)).unique())?._id;
    if (!identityId) identityId = await ctx.db.insert('identities', { issuer: args.issuer, subject: args.subject });
    const businessId = await ctx.db.insert('businesses', { provisioningKey: args.provisioningKey, name, tier: 'basic', pilotStatus: 'active', timeZone: 'Asia/Kolkata', currency: 'INR' });
    await ctx.db.insert('memberships', { businessId, identityId, role: 'owner', active: true });
    return businessId;
  },
});
export const setOwnerAccess = internalMutation({
  args: { businessId: v.id('businesses'), issuer: v.string(), subject: v.string(), active: v.boolean() },
  handler: async (ctx, args) => {
    const identity = await ctx.db.query('identities').withIndex('by_provider', q => q.eq('issuer', args.issuer).eq('subject', args.subject)).unique();
    const membership = identity && await ctx.db.query('memberships').withIndex('by_business_identity', q => q.eq('businessId', args.businessId).eq('identityId', identity._id)).unique();
    if (!membership) throw new ConvexError('Owner membership not found.');
    await ctx.db.patch(membership._id, { active: args.active });
  },
});
export const setPilotStatus = internalMutation({
  args: { businessId: v.id('businesses'), status: v.union(v.literal('active'), v.literal('paused')) },
  handler: async (ctx, { businessId, status }) => {
    if (!await ctx.db.get(businessId)) throw new ConvexError('Business not found.');
    await ctx.db.patch(businessId, { pilotStatus: status });
  },
});
