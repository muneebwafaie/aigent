import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import { requireOwner } from './lib/access';
import { appointmentNow } from './lib/appointmentClock';
import { minute, type AppointmentSettings, type ServiceDetails } from './lib/appointmentRules';
import { ownedAppointment, privateAppointment, privateArgs } from './appointments';
import { settingsFor, availableStarts, admitAppointment } from './lib/appointmentAdmission';

const versionArgs = { expectedVersion: v.number() };
const ownerArgs = { businessId: v.id('businesses'), appointmentId: v.id('appointments'), ...versionArgs };
function checkVersion(booking: Doc<'appointments'>, expected: number) {
  if (!Number.isSafeInteger(expected) || (booking.changeVersion ?? 0) !== expected) throw new ConvexError('This appointment changed in another session. Reload its latest details before trying again.');
}
async function visitorBooking(ctx: QueryCtx, access: { businessId: string; appointmentId: string; token: string }) {
  const booking = await privateAppointment(ctx, access);
  if (!booking) throw new ConvexError('Appointment link unavailable. Contact the business for a replacement link.');
  return booking;
}
async function checkCutoff(ctx: MutationCtx, booking: Doc<'appointments'>) {
  const settings = await settingsFor(ctx, booking.businessId);
  if (appointmentNow() >= booking.startsAt - (settings.changeCutoffMinutes ?? 60) * minute) {
    throw new ConvexError('The visitor change cutoff has passed. Contact the business to cancel or reschedule.');
  }
}
async function cancelBooking(ctx: MutationCtx, booking: Doc<'appointments'>, expected: number, actor: 'owner' | 'visitor') {
  // Authenticate first, then allow an already-completed cancellation to be retried.
  if (booking.status === 'cancelled') return;
  if (booking.status !== 'confirmed') throw new ConvexError('Only a confirmed appointment can be cancelled. Completed or no-show appointments cannot be reopened.');
  checkVersion(booking, expected);
  if (actor === 'visitor') await checkCutoff(ctx, booking);
  await ctx.db.patch('appointments', booking._id, { status: 'cancelled', cancelledAt: appointmentNow(), changedBy: actor, changeVersion: expected + 1 });
}
export const cancel = mutation({
  args: { ...privateArgs, ...versionArgs },
  handler: async (ctx, args) => cancelBooking(ctx, await visitorBooking(ctx, args), args.expectedVersion, 'visitor'),
});
export const ownerCancel = mutation({
  args: ownerArgs,
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.businessId);
    return cancelBooking(ctx, await ownedAppointment(ctx, args.businessId, args.appointmentId), args.expectedVersion, 'owner');
  },
});

function bookedService(booking: Doc<'appointments'>): ServiceDetails {
  return { name: booking.serviceName, description: booking.serviceDescription, pricePaise: booking.pricePaise,
    durationMinutes: booking.durationMinutes, afterBufferMinutes: booking.afterBufferMinutes };
}
function sameSchedulingModel(booking: Doc<'appointments'>, settings: AppointmentSettings) {
  return (booking.schedulingModel ?? 'capacity') === (settings.model ?? 'capacity');
}
async function destinationContext(ctx: QueryCtx, booking: Doc<'appointments'>, owner: boolean) {
  const business = await ctx.db.get('businesses', booking.businessId);
  const service = await ctx.db.get('appointmentServices', booking.serviceId);
  if (!business || service?.businessId !== booking.businessId || (!owner && (!service.isPublished || !service.published || business.pilotStatus !== 'active'))) {
    throw new ConvexError('This service is unavailable for rescheduling. Contact the business for help.');
  }
  const settings = await settingsFor(ctx, booking.businessId);
  if (!sameSchedulingModel(booking, settings)) throw new ConvexError('This appointment uses a different scheduling model from the business. Cancel it and arrange a new appointment.');
  if (booking.schedulingModel === 'staff' && !booking.staffId) throw new ConvexError('The original staff resource is unavailable. Contact the business for help.');
  return { businessId: booking.businessId, serviceId: booking.serviceId, staffId: booking.staffId, timeZone: business.timeZone,
    service: bookedService(booking), excludeAppointmentId: booking._id };
}
async function moveBooking(ctx: MutationCtx, booking: Doc<'appointments'>, startsAt: number, expected: number, actor: 'owner' | 'visitor') {
  if (booking.status !== 'confirmed') throw new ConvexError(booking.status === 'cancelled' ? 'This appointment is cancelled. Contact the business to arrange another appointment.' : 'Completed or no-show appointments cannot be rescheduled.');
  // Harmless response-loss replay of the immediately preceding successful move.
  if (Number.isSafeInteger(expected) && expected >= 0 && (booking.changeVersion ?? 0) === expected + 1 && booking.startsAt === startsAt) return;
  checkVersion(booking, expected);
  if (actor === 'visitor') await checkCutoff(ctx, booking);
  if (startsAt === booking.startsAt) return;
  const context = await destinationContext(ctx, booking, actor === 'owner');
  const destination = await admitAppointment(ctx, { ...context, startsAt });
  await ctx.db.insert('appointmentReschedules', { businessId: booking.businessId, appointmentId: booking._id, fromStartsAt: booking.startsAt, startsAt, changedAt: appointmentNow(), actor });
  // Move only the scheduled interval. Commercial, contact, source and resource
  // snapshots remain those the visitor booked, even when current names change.
  await ctx.db.patch('appointments', booking._id, { startsAt: destination.startsAt, timeZone: destination.timeZone,
    serviceEndsAt: destination.serviceEndsAt, protectedEndsAt: destination.protectedEndsAt, changedBy: actor, changeVersion: expected + 1 });
}
export const reschedule = mutation({
  args: { ...privateArgs, ...versionArgs, startsAt: v.number() },
  handler: async (ctx, args) => moveBooking(ctx, await visitorBooking(ctx, args), args.startsAt, args.expectedVersion, 'visitor'),
});
export const ownerReschedule = mutation({
  args: { ...ownerArgs, startsAt: v.number() },
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.businessId);
    return moveBooking(ctx, await ownedAppointment(ctx, args.businessId, args.appointmentId), args.startsAt, args.expectedVersion, 'owner');
  },
});
async function destinationSlots(ctx: QueryCtx, booking: Doc<'appointments'>, date: string, now: number, owner: boolean) {
  if (booking.status !== 'confirmed' || !Number.isSafeInteger(now)) return null;
  const settings = await settingsFor(ctx, booking.businessId);
  if (!sameSchedulingModel(booking, settings) || (booking.schedulingModel === 'staff' && !booking.staffId)) return null;
  const context = await destinationContext(ctx, booking, owner);
  const starts = await availableStarts(ctx, { ...context, settings, date, now });
  return { timeZone: context.timeZone, starts: starts.filter(start => start !== booking.startsAt) };
}
const dateArgs = { date: v.string(), currentMinute: v.number() };
export const privateAvailability = query({
  args: { ...privateArgs, ...dateArgs },
  handler: async (ctx, args) => {
    const booking = await privateAppointment(ctx, args);
    if (!booking) return null;
    // Advisory time only. Mutation admission and cutoff always use the server clock.
    const settings = await settingsFor(ctx, booking.businessId);
    if (args.currentMinute >= booking.startsAt - (settings.changeCutoffMinutes ?? 60) * minute) return null;
    const service = await ctx.db.get('appointmentServices', booking.serviceId);
    const business = await ctx.db.get('businesses', booking.businessId);
    if (!service?.isPublished || !service.published || service.businessId !== booking.businessId || business?.pilotStatus !== 'active') return null;
    return destinationSlots(ctx, booking, args.date, args.currentMinute, false);
  },
});
export const ownerAvailability = query({
  args: { businessId: v.id('businesses'), appointmentId: v.id('appointments'), ...dateArgs },
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.businessId);
    return destinationSlots(ctx, await ownedAppointment(ctx, args.businessId, args.appointmentId), args.date, args.currentMinute, true);
  },
});

// Authoritative change history extends existing saved confirmation/cancellation,
// rather than replacing older workflow records with a new generic event ledger.
export const history = query({
  args: { businessId: v.id('businesses'), appointmentId: v.id('appointments'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, appointmentId, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    await ownedAppointment(ctx, businessId, appointmentId);
    const result = await ctx.db.query('appointmentReschedules').withIndex('by_appointment', q => q.eq('businessId', businessId).eq('appointmentId', appointmentId)).order('desc').paginate(paginationOpts);
    return { ...result, page: result.page.map(row => ({ id: row._id, fromStartsAt: row.fromStartsAt, startsAt: row.startsAt, changedAt: row.changedAt, actor: row.actor })) };
  },
});
