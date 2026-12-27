import { v, ConvexError } from 'convex/values';
import { query, mutation, internalMutation } from './_generated/server';
import { internal } from './_generated/api';
import { requireOwner } from './lib/access';
import { registeredSite } from './sites';
import { normalizeHostname } from './lib/hostname';
import { capabilitySetup } from './lib/capabilitySetup';

const dayMs = 86_400_000;
const periodArgs = { businessId: v.id('businesses'), throughDay: v.number(), days: v.union(v.literal(1), v.literal(7), v.literal(30)) };
function interval(throughDay: number, days: number) {
  if (!Number.isSafeInteger(throughDay) || throughDay < 30 || throughDay > 99_999_999) throw new ConvexError('Choose a valid reporting period.');
  return { firstDay: throughDay - days + 1, start: (throughDay - days + 1) * dayMs, end: (throughDay + 1) * dayMs };
}

// Anonymous callers can report only traffic, never a conversion or a custom payload.
export const recordVisit = mutation({
  args: { businessId: v.id('businesses'), hostname: v.string(), visitId: v.string() },
  handler: async (ctx, { businessId, hostname: input, visitId }): Promise<{ recorded: boolean; external: { region: 'us' | 'eu'; projectToken: string } | null }> => {
    if (input.length > 253 || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(visitId)) return { recorded: false, external: null };
    const hostname = normalizeHostname(input);
    const site = hostname ? await registeredSite(ctx, hostname) : null;
    const business = site?.businessId === businessId && await ctx.db.get('businesses', businessId);
    if (!business || business.pilotStatus !== 'active') return { recorded: false, external: null };
    const day = Math.floor(Date.now() / dayMs);
    const current = await ctx.db.query('analyticsDays').withIndex('by_business_day', q => q.eq('businessId', businessId).eq('day', day)).unique();
    if (current?.visitIds.includes(visitId)) return { recorded: false, external: null };
    if (current && current.visitIds.length >= 1000) {
      if (!current.capped) await ctx.db.patch('analyticsDays', current._id, { capped: true });
      return { recorded: false, external: null };
    }
    if (current) await ctx.db.patch('analyticsDays', current._id, { visitIds: [...current.visitIds, visitId] });
    else {
      const dayId = await ctx.db.insert('analyticsDays', { businessId, day, visitIds: [visitId], capped: false });
      await ctx.scheduler.runAt((day + 35) * dayMs, internal.analytics.expireDay, { dayId });
    }
    const settings = await ctx.db.query('analyticsSettings').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    return { recorded: true, external: settings?.enabled ? { region: settings.region, projectToken: settings.projectToken } : null };
  },
});
export const expireDay = internalMutation({
  args: { dayId: v.id('analyticsDays') },
  handler: async (ctx, { dayId }) => { if (await ctx.db.get('analyticsDays', dayId)) await ctx.db.delete('analyticsDays', dayId); },
});

export const traffic = query({
  args: periodArgs,
  handler: async (ctx, { businessId, throughDay, days }) => {
    await requireOwner(ctx, businessId);
    const { firstDay } = interval(throughDay, days);
    const rows = await ctx.db.query('analyticsDays').withIndex('by_business_day', q => q.eq('businessId', businessId).gte('day', firstDay).lte('day', throughDay)).take(30);
    const daily = Array.from({ length: days }, (_, i) => {
      const day = firstDay + i, row = rows.find(row => row.day === day);
      return { day, visits: row?.visitIds.length ?? 0, capped: row?.capped ?? false };
    });
    return { daily, visits: daily.reduce((sum, row) => sum + row.visits, 0), capped: daily.some(row => row.capped) };
  },
});

export const conversions = query({
  args: { ...periodArgs, workflow: v.union(v.literal('orders'), v.literal('appointments'), v.literal('inquiries')) },
  handler: async (ctx, { businessId, throughDay, days, workflow }) => {
    await requireOwner(ctx, businessId);
    const { start, end } = interval(throughDay, days);
    const setup = await capabilitySetup(ctx, businessId);
    const capabilities = setup?.published ?? setup?.draft;
    // Iterate with an explicit byte/row budget: backend pagination byte limits
    // are advisory on some local versions. Read at most one sentinel record
    // beyond the budget and never expose a truncated count.
    const records = workflow === 'orders'
      ? ctx.db.query('orders').withIndex('by_business_source', q => q.eq('businessId', businessId).eq('source', 'website').gte('_creationTime', start).lt('_creationTime', end))
      : workflow === 'appointments'
        ? ctx.db.query('appointments').withIndex('by_business_source', q => q.eq('businessId', businessId).eq('source', 'website').gte('_creationTime', start).lt('_creationTime', end))
        : ctx.db.query('inquirySubmissions').withIndex('by_business', q => q.eq('businessId', businessId).gte('_creationTime', start).lt('_creationTime', end));
    const enabled = !!capabilities?.[workflow === 'orders' ? 'commerce' : workflow === 'appointments' ? 'appointments' : 'forms'];
    let count = 0, bytes = 0;
    const encoder = new TextEncoder();
    for await (const record of records) {
      count++;
      bytes += encoder.encode(JSON.stringify(record)).byteLength;
      if (count > 1000 || bytes > 2_000_000) return { visible: true, count: null };
    }
    return { visible: enabled || count > 0, count };
  },
});

export const configuration = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    await requireOwner(ctx, businessId);
    const settings = await ctx.db.query('analyticsSettings').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    return { enabled: settings?.enabled ?? false, region: settings?.region ?? 'us' as const, projectToken: settings?.projectToken ?? '' };
  },
});
export const saveConfiguration = mutation({
  args: { businessId: v.id('businesses'), enabled: v.boolean(), region: v.union(v.literal('us'), v.literal('eu')), projectToken: v.string() },
  handler: async (ctx, { businessId, enabled, region, projectToken: input }) => {
    await requireOwner(ctx, businessId);
    const projectToken = enabled ? input.trim() : '';
    if (enabled && !/^phc_[A-Za-z0-9]{10,200}$/.test(projectToken)) throw new ConvexError('Use an existing PostHog public project token beginning phc_. Never enter a secret or personal API key.');
    const settings = await ctx.db.query('analyticsSettings').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    const value = { businessId, enabled, region, projectToken };
    if (settings) await ctx.db.replace('analyticsSettings', settings._id, value);
    else await ctx.db.insert('analyticsSettings', value);
  },
});
