import { mutation, query } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { requireOwner } from './lib/access';
import { availabilityBlocks, localAppointmentInstant } from './lib/appointmentBlocks';
import { day } from './lib/appointmentRules';

export const ownerList = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const business = await requireOwner(ctx, businessId);
    return { timeZone: business.timeZone, blocks: await availabilityBlocks(ctx, businessId) };
  },
});
export const addBreak = mutation({
  args: { businessId: v.id('businesses'), weekday: v.number(), open: v.number(), close: v.number() },
  handler: async (ctx, { businessId, weekday, open, close }) => {
    const business = await requireOwner(ctx, businessId);
    if (![weekday, open, close].every(Number.isInteger) || weekday < 0 || weekday > 6 || open < 0 || close > 1440 || open >= close) throw new ConvexError('Choose a weekday and a same-day break with start before end.');
    if ((await availabilityBlocks(ctx, businessId)).length >= 200) throw new ConvexError('Remove an old break or time off before adding more (limit 200).');
    return ctx.db.insert('appointmentAvailability', { businessId, kind: 'weekly', weekday, open, close, timeZone: business.timeZone });
  },
});
export const addTimeOff = mutation({
  args: { businessId: v.id('businesses'), localStartsAt: v.string(), localEndsAt: v.string(), note: v.string() },
  handler: async (ctx, { businessId, localStartsAt, localEndsAt, note: input }) => {
    const business = await requireOwner(ctx, businessId);
    const startsAt = localAppointmentInstant(localStartsAt, business.timeZone);
    const endsAt = localAppointmentInstant(localEndsAt, business.timeZone);
    const note = input.trim();
    if (endsAt <= startsAt || endsAt - startsAt > 366 * day || note.length > 500) throw new ConvexError('Time off must end after it starts, last at most 366 days, and have a note up to 500 characters.');
    if ((await availabilityBlocks(ctx, businessId)).length >= 200) throw new ConvexError('Remove an old break or time off before adding more (limit 200).');
    return ctx.db.insert('appointmentAvailability', { businessId, kind: 'time-off', startsAt, endsAt, timeZone: business.timeZone, note });
  },
});
export const remove = mutation({
  args: { businessId: v.id('businesses'), blockId: v.id('appointmentAvailability') },
  handler: async (ctx, { businessId, blockId }) => {
    await requireOwner(ctx, businessId);
    const block = await ctx.db.get('appointmentAvailability', blockId);
    if (!block || block.businessId !== businessId) throw new ConvexError('Availability block unavailable in this business.');
    await ctx.db.delete('appointmentAvailability', blockId);
  },
});
