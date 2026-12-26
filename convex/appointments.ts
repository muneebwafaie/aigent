import { query, mutation, internalMutation, type QueryCtx } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireOwner } from './lib/access';
import { capabilitySetup } from './lib/capabilitySetup';
import { normalizeHostname } from './lib/hostname';
import { appointmentNow } from './lib/appointmentClock';
import { bookingPolicy } from './lib/appointmentPolicy';
import { bookingArgs, day, defaultSettings, effectiveService, localDate, minute, serviceValidator, settingsFields, schedulingModel, tokenDigest, validateService, validateSettings, withinNotice } from './lib/appointmentRules';

import { eligibleStaff } from './lib/appointmentStaff';
import { resourceStarts, freeResource } from './lib/appointmentResources';

const contextArgs = { businessId: v.id('businesses'), hostname: v.string() };
export async function settingsFor(ctx: QueryCtx, businessId: Id<'businesses'>) {
  return await ctx.db.query('appointmentSettings').withIndex('by_business', q => q.eq('businessId', businessId)).unique() ?? defaultSettings();
}
async function publishedBusiness(ctx: QueryCtx, businessId: Id<'businesses'>, input: string) {
  const hostname = normalizeHostname(input);
  if (!hostname) return null;
  const address = await ctx.db.query('hostnames').withIndex('by_hostname', q => q.eq('hostname', hostname)).unique();
  if (address?.businessId !== businessId) return null;
  const business = await ctx.db.get('businesses', businessId);
  const website = await ctx.db.query('websites').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
  const setup = await capabilitySetup(ctx, businessId);
  return business?.pilotStatus === 'active' && website?.published && setup?.published?.appointments
    ? { business, title: website.published.title, contact: website.published.contact } : null;
}
async function ownedService(ctx: QueryCtx, businessId: Id<'businesses'>, serviceId: Id<'appointmentServices'>) {
  const service = await ctx.db.get('appointmentServices', serviceId);
  if (!service || service.businessId !== businessId) throw new ConvexError('Service unavailable in this business.');
  return service;
}
async function ownedAppointment(ctx: QueryCtx, businessId: Id<'businesses'>, appointmentId: Id<'appointments'>) {
  const booking = await ctx.db.get('appointments', appointmentId);
  if (!booking || booking.businessId !== businessId) throw new ConvexError('Appointment unavailable in this business.');
  return booking;
}
function visitorDetails(booking: Doc<'appointments'>) {
  return { appointmentId: booking._id, status: booking.status, businessName: booking.businessName, businessContact: booking.businessContact,
    staffId: booking.staffId, staffName: booking.staffName, schedulingModel: booking.schedulingModel ?? 'capacity', serviceName: booking.serviceName, serviceDescription: booking.serviceDescription, durationMinutes: booking.durationMinutes, pricePaise: booking.pricePaise,
    timeZone: booking.timeZone, startsAt: booking.startsAt, serviceEndsAt: booking.serviceEndsAt, visitorName: booking.visitorName, phone: booking.phone };
}
// Every confirmed interval is at most 24h. This indexed range includes previous-day buffers.
// The sentinel rejects excessive density; it must never turn omitted commitments into free time.
export async function commitments(ctx: QueryCtx, businessId: Id<'businesses'>, start: number, end: number) {
  const rows = await ctx.db.query('appointments').withIndex('by_business_start', q =>
    q.eq('businessId', businessId).gte('startsAt', start - day).lt('startsAt', end)).take(5001);
  if (rows[5000]) throw new ConvexError('Online availability needs owner assistance for this date. Please contact the business.');
  return rows.filter(booking => booking.protectedEndsAt > start);
}

export const getSettings = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const business = await requireOwner(ctx, businessId);
    const settings = await settingsFor(ctx, businessId);
    const existing = await ctx.db.query('appointments').withIndex('by_business_start', q => q.eq('businessId', businessId)).first();
    return { ...settings, timeZone: business.timeZone, hasBookings: !!existing };
  },
});
export const saveSettings = mutation({
  args: { businessId: v.id('businesses'), timeZone: v.string(), model: v.optional(schedulingModel), ...settingsFields },
  handler: async (ctx, { businessId, timeZone: input, ...settings }) => {
    await requireOwner(ctx, businessId);
    const timeZone = input.trim();
    validateSettings(settings, timeZone);
    const existing = await ctx.db.query('appointmentSettings').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    const model = settings.model ?? existing?.model ?? 'capacity';
    if (model !== (existing?.model ?? 'capacity')) {
      const now = appointmentNow();
      const future = await ctx.db.query('appointments').withIndex('by_business_start', q => q.eq('businessId', businessId).gte('startsAt', now - day)).take(5001);
      if (future[5000] || future.some(booking => booking.status === 'confirmed' && booking.protectedEndsAt > now)) {
        throw new ConvexError('Scheduling model cannot change while confirmed appointments or their buffers are still active. Finish or explicitly cancel those commitments first.');
      }
    }
    const values = { ...settings, model, businessId };
    if (existing) await ctx.db.replace('appointmentSettings', existing._id, values);
    else await ctx.db.insert('appointmentSettings', values);
    await ctx.db.patch('businesses', businessId, { timeZone });
  },
});
export const ownerServices = query({
  args: { businessId: v.id('businesses'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    return ctx.db.query('appointmentServices').withIndex('by_business', q => q.eq('businessId', businessId)).order('desc').paginate(paginationOpts);
  },
});
export const saveService = mutation({
  args: { businessId: v.id('businesses'), serviceId: v.optional(v.id('appointmentServices')), details: serviceValidator },
  handler: async (ctx, { businessId, serviceId, details }) => {
    await requireOwner(ctx, businessId);
    const draft = validateService(details);
    if (serviceId) {
      await ownedService(ctx, businessId, serviceId);
      await ctx.db.patch('appointmentServices', serviceId, { draft });
      return serviceId;
    }
    return ctx.db.insert('appointmentServices', { businessId, draft, isPublished: false });
  },
});
export const publishService = mutation({
  args: { businessId: v.id('businesses'), serviceId: v.id('appointmentServices'), publish: v.boolean() },
  handler: async (ctx, { businessId, serviceId, publish }) => {
    await requireOwner(ctx, businessId);
    const service = await ownedService(ctx, businessId, serviceId);
    await ctx.db.patch('appointmentServices', serviceId, { published: publish ? service.draft : undefined, isPublished: publish });
  },
});
export const catalog = query({
  args: { ...contextArgs, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, hostname, paginationOpts }) => {
    const context = await publishedBusiness(ctx, businessId, hostname);
    if (!context) return { page: [], isDone: true, continueCursor: '' };
    const settings = await settingsFor(ctx, businessId);
    const result = await ctx.db.query('appointmentServices').withIndex('by_publication', q => q.eq('businessId', businessId).eq('isPublished', true)).paginate(paginationOpts);
    return { ...result, page: result.page.flatMap(service => {
      if (!service.published) return [];
      const details = effectiveService(service.published, settings);
      return [{ serviceId: service._id, name: details.name, description: details.description, pricePaise: details.pricePaise,
        durationMinutes: details.durationMinutes, timeZone: context.business.timeZone }];
    }) };
  },
});
export const staffOptions = query({
  args: { ...contextArgs, serviceId: v.id('appointmentServices') },
  handler: async (ctx, { businessId, hostname, serviceId }) => {
    const context = await publishedBusiness(ctx, businessId, hostname);
    const service = await ctx.db.get('appointmentServices', serviceId);
    if (!context || service?.businessId !== businessId || !service.published) return null;
    const settings = await settingsFor(ctx, businessId);
    return { model: settings.model ?? 'capacity', staff: settings.model === 'staff'
      ? (await eligibleStaff(ctx, businessId, serviceId)).map(person => ({ staffId: person._id, name: person.name })) : [] };
  },
});
export const availability = query({
  args: { ...contextArgs, serviceId: v.id('appointmentServices'), date: v.string(), currentMinute: v.number(), staffId: v.optional(v.id('appointmentStaff')) },
  handler: async (ctx, { businessId, hostname, serviceId, date, currentMinute, staffId }) => {
    const context = await publishedBusiness(ctx, businessId, hostname);
    const service = await ctx.db.get('appointmentServices', serviceId);
    if (!context || service?.businessId !== businessId || !service.published || !Number.isSafeInteger(currentMinute)) return [];
    const settings = await settingsFor(ctx, businessId);
    const details = effectiveService(service.published, settings);
    const protectedMinutes = details.durationMinutes + details.afterBufferMinutes;
    let resources;
    try { resources = await resourceStarts(ctx, { businessId, serviceId, settings, date, timeZone: context.business.timeZone, protectedMinutes, staffId }); }
    catch (error) { if (staffId) return []; throw error; }
    const starts = [...new Set(resources.flatMap(resource => resource.starts))].sort((a, b) => a - b).filter(start => withinNotice(start, currentMinute, settings));
    if (!starts.length) return [];
    const rows = await commitments(ctx, businessId, starts[0], starts.at(-1)! + (details.durationMinutes + details.afterBufferMinutes) * minute);
    return starts.filter(start => freeResource(start, protectedMinutes, settings, resources, rows));
  },
});
// Only the secure-random action can invoke admission. All capacity reads and insertion
// share this serializable transaction, including index-range conflicts under contention.
export const reserve = internalMutation({
  args: { ...bookingArgs, tokenHash: v.string() },
  handler: async (ctx, { businessId, hostname, serviceId, startsAt, visitorName: input, phone: inputPhone, tokenHash, staffId }) => {
    const context = await publishedBusiness(ctx, businessId, hostname);
    const service = await ctx.db.get('appointmentServices', serviceId);
    if (!context || service?.businessId !== businessId || !service.published) throw new ConvexError('This service is not available for online booking.');
    const visitorName = input.trim();
    const phone = inputPhone.trim().replace(/[\s()-]/g, '');
    if (!visitorName || visitorName.length > 120 || !/^\+?\d{7,15}$/.test(phone)) throw new ConvexError('Enter your name and a phone number with 7–15 digits.');
    const settings = await settingsFor(ctx, businessId);
    const details = effectiveService(service.published, settings);
    const now = appointmentNow();
    const protectedMinutes = details.durationMinutes + details.afterBufferMinutes;
    if (!Number.isSafeInteger(startsAt) || !Number.isFinite(new Date(startsAt).getTime())) throw new ConvexError('Choose a valid appointment time.');
    const resources = await resourceStarts(ctx, { businessId, serviceId, settings, date: localDate(startsAt, context.business.timeZone), timeZone: context.business.timeZone, protectedMinutes, staffId });
    if (!withinNotice(startsAt, now, settings) ||
        !resources.some(resource => resource.starts.includes(startsAt))) {
      throw new ConvexError('That time is not within current booking hours, notice or horizon. Choose another.');
    }
    const serviceEndsAt = startsAt + details.durationMinutes * minute;
    const protectedEndsAt = serviceEndsAt + details.afterBufferMinutes * minute;
    const rows = await commitments(ctx, businessId, startsAt, protectedEndsAt);
    const resource = freeResource(startsAt, protectedMinutes, settings, resources, rows);
    if (!resource) throw new ConvexError('That time is no longer available. Choose another.');
    return ctx.db.insert('appointments', { businessId, serviceId, schedulingModel: settings.model ?? 'capacity', staffId: resource.person?._id, staffName: resource.person?.name, source: 'website', status: 'confirmed',
      businessName: context.title, businessContact: context.contact, serviceName: details.name, serviceDescription: details.description,
      durationMinutes: details.durationMinutes, afterBufferMinutes: details.afterBufferMinutes, pricePaise: details.pricePaise, timeZone: context.business.timeZone,
      visitorName, phone, startsAt, serviceEndsAt, protectedEndsAt, confirmedAt: now, tokenHash,
      bookingPolicy: bookingPolicy(settings, context.business.timeZone, resource.person?.hours) });
  },
});
export const ownerList = query({
  args: { businessId: v.id('businesses'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    const result = await ctx.db.query('appointments').withIndex('by_business_start', q => q.eq('businessId', businessId)).order('desc').paginate(paginationOpts);
    return { ...result, page: result.page.map(booking => ({ ...visitorDetails(booking), source: booking.source,
      afterBufferMinutes: booking.afterBufferMinutes, protectedEndsAt: booking.protectedEndsAt, hasPrivateLink: !!booking.tokenHash })) };
  },
});
export const privateView = query({
  args: { businessId: v.string(), appointmentId: v.string(), token: v.string() },
  handler: async (ctx, { businessId: inputBusiness, appointmentId: inputAppointment, token }) => {
    const businessId = ctx.db.normalizeId('businesses', inputBusiness);
    const appointmentId = ctx.db.normalizeId('appointments', inputAppointment);
    if (!businessId || !appointmentId || !/^[a-f0-9]{64}$/.test(token)) return null;
    const booking = await ctx.db.get('appointments', appointmentId);
    if (!booking || booking.businessId !== businessId || !booking.tokenHash || await tokenDigest(token) !== booking.tokenHash) return null;
    return visitorDetails(booking);
  },
});
export const revokeLink = mutation({
  args: { businessId: v.id('businesses'), appointmentId: v.id('appointments') },
  handler: async (ctx, { businessId, appointmentId }) => {
    await requireOwner(ctx, businessId);
    await ownedAppointment(ctx, businessId, appointmentId);
    await ctx.db.patch('appointments', appointmentId, { tokenHash: undefined });
  },
});
export const replaceLink = internalMutation({
  args: { businessId: v.id('businesses'), appointmentId: v.id('appointments'), tokenHash: v.string() },
  handler: async (ctx, { businessId, appointmentId, tokenHash }) => {
    await requireOwner(ctx, businessId);
    await ownedAppointment(ctx, businessId, appointmentId);
    await ctx.db.patch('appointments', appointmentId, { tokenHash });
  },
});
