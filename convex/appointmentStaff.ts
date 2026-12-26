import { ConvexError, v } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import { mutation, query } from './_generated/server';
import { requireOwner } from './lib/access';
import { activeStaff, ownedStaff } from './lib/appointmentStaff';
import { defaultSettings, hoursValidator, validateSettings } from './lib/appointmentRules';

export const ownerList = query({
  args: { businessId: v.id('businesses'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    return ctx.db.query('appointmentStaff').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').paginate(paginationOpts);
  },
});
export const save = mutation({
  args: { businessId: v.id('businesses'), staffId: v.optional(v.id('appointmentStaff')), name: v.string(), active: v.boolean(),
    hours: hoursValidator, serviceIds: v.array(v.id('appointmentServices')) },
  handler: async (ctx, { businessId, staffId, name: input, active, hours, serviceIds }) => {
    const business = await requireOwner(ctx, businessId);
    const existing = staffId ? await ownedStaff(ctx, businessId, staffId) : null;
    const name = input.trim();
    if (!name || name.length > 120 || serviceIds.length > 100 || new Set(serviceIds).size !== serviceIds.length) throw new ConvexError('Use a staff name up to 120 characters and up to 100 distinct eligible services.');
    validateSettings({ ...defaultSettings(), hours }, business.timeZone);
    for (const serviceId of serviceIds) {
      const service = await ctx.db.get('appointmentServices', serviceId);
      if (!service || service.businessId !== businessId) throw new ConvexError('Service unavailable in this business.');
    }
    if (active && !existing?.active && (await activeStaff(ctx, businessId)).length >= 100) throw new ConvexError('At most 100 bookable staff can be active.');
    const values = { businessId, name, active, hours, serviceIds };
    if (staffId) { await ctx.db.patch('appointmentStaff', staffId, values); return staffId; }
    return ctx.db.insert('appointmentStaff', values);
  },
});
export const remove = mutation({
  args: { businessId: v.id('businesses'), staffId: v.id('appointmentStaff') },
  handler: async (ctx, { businessId, staffId }) => {
    await requireOwner(ctx, businessId); await ownedStaff(ctx, businessId, staffId);
    await ctx.db.patch('appointmentStaff', staffId, { active: false });
  },
});
