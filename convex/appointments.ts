import { query, mutation, internalMutation, type QueryCtx } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import type { Doc, Id } from './_generated/dataModel';
import { requireOwner } from './lib/access';
import { capabilitySetup } from './lib/capabilitySetup';
import { normalizeHostname } from './lib/hostname';
import { appointmentNow } from './lib/appointmentClock';
import { eligibleStaff } from './lib/appointmentStaff';
import { bookingArgs, day, hasProtectedCommitment, schedulingModel, effectiveService, minute, serviceValidator, settingsFields, tokenDigest, validateService, validateSettings } from './lib/appointmentRules';

import { settingsFor, availableStarts, admitAppointment } from './lib/appointmentAdmission';

const contextArgs = { businessId: v.id('businesses'), hostname: v.string() };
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
export async function ownedAppointment(ctx: QueryCtx, businessId: Id<'businesses'>, appointmentId: Id<'appointments'>) {
  const booking = await ctx.db.get('appointments', appointmentId);
  if (!booking || booking.businessId !== businessId) throw new ConvexError('Appointment unavailable in this business.');
  return booking;
}
function visitorDetails(booking: Doc<'appointments'>) {
  return { appointmentId: booking._id, staffId: booking.staffId, staffName: booking.staffName, schedulingModel: booking.schedulingModel ?? 'capacity', status: booking.status, changeVersion: booking.changeVersion ?? 0, businessName: booking.businessName, businessContact: booking.businessContact,
    serviceName: booking.serviceName, serviceDescription: booking.serviceDescription, durationMinutes: booking.durationMinutes, pricePaise: booking.pricePaise,
    timeZone: booking.timeZone, startsAt: booking.startsAt, serviceEndsAt: booking.serviceEndsAt, visitorName: booking.visitorName, phone: booking.phone };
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
      if (future[5000] || future.some(booking => hasProtectedCommitment(booking, now))) {
        throw new ConvexError('Scheduling model cannot change while appointments or their buffers are still active. Wait for protected time to finish, or explicitly cancel confirmed appointments first.');
      }
    }
    const values = { ...settings, changeCutoffMinutes: settings.changeCutoffMinutes ?? existing?.changeCutoffMinutes ?? 60, model, businessId };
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
    return availableStarts(ctx, { businessId, serviceId, timeZone: context.business.timeZone, settings, service: service.published, date, now: currentMinute, staffId });
  },
});
// Website admission is invoked by the secure-random action. Manual creation uses
// the same shared helper in its owner-authorized serializable mutation.
export const reserve = internalMutation({
  args: { ...bookingArgs, tokenHash: v.string() },
  handler: async (ctx, { businessId, hostname, serviceId, startsAt, visitorName: input, phone: inputPhone, tokenHash, staffId }) => {
    const context = await publishedBusiness(ctx, businessId, hostname);
    const service = await ctx.db.get('appointmentServices', serviceId);
    if (!context || service?.businessId !== businessId || !service.published) throw new ConvexError('This service is not available for online booking.');
    const visitorName = input.trim();
    const phone = inputPhone.trim().replace(/[\s()-]/g, '');
    if (!visitorName || visitorName.length > 120 || !/^\+?\d{7,15}$/.test(phone)) throw new ConvexError('Enter your name and a phone number with 7–15 digits.');
    const snapshot = await admitAppointment(ctx, { businessId, serviceId, timeZone: context.business.timeZone, service: service.published, startsAt, staffId });
    return ctx.db.insert('appointments', { businessId, serviceId, source: 'website', status: 'confirmed',
      businessName: context.title, businessContact: context.contact, ...snapshot, visitorName, phone, tokenHash });
  },
});
function ownerBookingView(booking: Doc<'appointments'>) {
  return { ...visitorDetails(booking), source: booking.source,
    attendanceRecordedAt: booking.attendanceRecordedAt, attendanceRecordedBy: booking.attendanceRecordedBy,
    afterBufferMinutes: booking.afterBufferMinutes, protectedEndsAt: booking.protectedEndsAt, hasPrivateLink: !!booking.tokenHash };
}
export const ownerGet = query({
  args: { businessId: v.id('businesses'), appointmentId: v.id('appointments') },
  handler: async (ctx, { businessId, appointmentId }) => {
    await requireOwner(ctx, businessId);
    return ownerBookingView(await ownedAppointment(ctx, businessId, appointmentId));
  },
});
export const ownerList = query({
  args: { businessId: v.id('businesses'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    const result = await ctx.db.query('appointments').withIndex('by_business_start', q => q.eq('businessId', businessId)).order('desc').paginate(paginationOpts);
    return { ...result, page: result.page.map(ownerBookingView) };
  },
});
export const privateView = query({
  args: { businessId: v.string(), appointmentId: v.string(), token: v.string() },
  handler: async (ctx, { businessId: inputBusiness, appointmentId: inputAppointment, token }) => {
    const booking = await privateAppointment(ctx, { businessId: inputBusiness, appointmentId: inputAppointment, token });
    if (!booking) return null;
    const settings = await settingsFor(ctx, booking.businessId);
    return { ...visitorDetails(booking), changeCutoffAt: booking.startsAt - (settings.changeCutoffMinutes ?? 60) * minute };
  },
});
export const privateArgs = { businessId: v.string(), appointmentId: v.string(), token: v.string() };
export async function privateAppointment(ctx: QueryCtx, access: { businessId: string; appointmentId: string; token: string }) {
  const businessId = ctx.db.normalizeId('businesses', access.businessId);
  const appointmentId = ctx.db.normalizeId('appointments', access.appointmentId);
  if (!businessId || !appointmentId || !/^[a-f0-9]{64}$/.test(access.token)) return null;
  const booking = await ctx.db.get('appointments', appointmentId);
  if (!booking || booking.businessId !== businessId || !booking.tokenHash || await tokenDigest(access.token) !== booking.tokenHash) return null;
  return booking;
}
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
