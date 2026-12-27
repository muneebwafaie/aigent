import { ConvexError } from 'convex/values';
import type { QueryCtx, MutationCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';
import { bookingPolicy } from './appointmentPolicy';
import { appointmentNow } from './appointmentClock';
import { blockedIntervals, overlapsBlock } from './appointmentBlocks';
import { day, defaultSettings, effectiveService, localDate, minute, withinNotice, type AppointmentSettings, type ServiceDetails } from './appointmentRules';
import { resourceStarts, freeResource } from './appointmentResources';

export async function settingsFor(ctx: QueryCtx, businessId: Id<'businesses'>) {
  return await ctx.db.query('appointmentSettings').withIndex('by_business', q => q.eq('businessId', businessId)).unique() ?? defaultSettings();
}
// Each protected snapshot is at most 24h, including previous-day buffers. The
// sentinel fails closed instead of treating omitted commitments as free time.
export async function commitments(ctx: QueryCtx, businessId: Id<'businesses'>, start: number, end: number, excludeAppointmentId?: Id<'appointments'>) {
  const rows = await ctx.db.query('appointments').withIndex('by_business_start', q =>
    q.eq('businessId', businessId).gte('startsAt', start - day).lt('startsAt', end)).take(5001);
  if (rows[5000]) throw new ConvexError('Online availability needs owner assistance for this date. Please contact the business.');
  return rows.filter(booking => booking.status === 'confirmed' && booking._id !== excludeAppointmentId && booking.protectedEndsAt > start);
}
type AvailabilityInput = { businessId: Id<'businesses'>; serviceId: Id<'appointmentServices'>; staffId?: Id<'appointmentStaff'>; timeZone: string; settings: AppointmentSettings; service: ServiceDetails; date: string; now: number; excludeAppointmentId?: Id<'appointments'> };
export async function availableStarts(ctx: QueryCtx, input: AvailabilityInput) {
  const { businessId, serviceId, staffId, timeZone, settings, service, date, now, excludeAppointmentId } = input;
  const details = effectiveService(service, settings);
  const protection = (details.durationMinutes + details.afterBufferMinutes) * minute;
  let resources;
  try { resources = await resourceStarts(ctx, { businessId, serviceId, staffId, settings, date, timeZone, protectedMinutes: protection / minute }); }
  catch (error) { if (staffId) return []; throw error; }
  const starts = [...new Set(resources.flatMap(resource => resource.starts))].sort((a, b) => a - b).filter(start => withinNotice(start, now, settings));
  if (!starts.length) return [];
  const start = starts[0], end = starts.at(-1)! + protection;
  const rows = await commitments(ctx, businessId, start, end, excludeAppointmentId);
  const blocks = await blockedIntervals(ctx, businessId, start, end);
  return starts.filter(time => !overlapsBlock(time, time + protection, blocks) && freeResource(time, protection / minute, settings, resources, rows));
}
// Invoke only inside the mutation that inserts/moves the appointment. Reads of
// commitments, blocks and settings then participate in the same atomic admission.
export async function admitAppointment(ctx: MutationCtx, input: { businessId: Id<'businesses'>; serviceId: Id<'appointmentServices'>; staffId?: Id<'appointmentStaff'>; timeZone: string; service: ServiceDetails; startsAt: number; excludeAppointmentId?: Id<'appointments'> }) {
  const { businessId, serviceId, staffId, timeZone, service, startsAt, excludeAppointmentId } = input;
  const settings = await settingsFor(ctx, businessId);
  const details = effectiveService(service, settings);
  const now = appointmentNow();
  if (!Number.isSafeInteger(startsAt) || !Number.isFinite(new Date(startsAt).getTime())) throw new ConvexError('Choose a valid appointment time.');
  const protectedMinutes = details.durationMinutes + details.afterBufferMinutes;
  const resources = await resourceStarts(ctx, { businessId, serviceId, staffId, settings, date: localDate(startsAt, timeZone), timeZone, protectedMinutes });
  if (!withinNotice(startsAt, now, settings) || !resources.some(resource => resource.starts.includes(startsAt))) {
    throw new ConvexError('That time is not within current booking hours, notice or horizon. Choose another.');
  }
  const serviceEndsAt = startsAt + details.durationMinutes * minute;
  const protectedEndsAt = serviceEndsAt + details.afterBufferMinutes * minute;
  const rows = await commitments(ctx, businessId, startsAt, protectedEndsAt, excludeAppointmentId);
  const blocks = await blockedIntervals(ctx, businessId, startsAt, protectedEndsAt);
  const resource = freeResource(startsAt, protectedMinutes, settings, resources, rows);
  if (overlapsBlock(startsAt, protectedEndsAt, blocks) || !resource) throw new ConvexError('That time is no longer available. Choose another.');
  return { serviceName: details.name, serviceDescription: details.description, durationMinutes: details.durationMinutes,
    afterBufferMinutes: details.afterBufferMinutes, pricePaise: details.pricePaise, timeZone, startsAt, serviceEndsAt, protectedEndsAt, confirmedAt: now,
    bookingPolicy: bookingPolicy(settings, timeZone, resource.person?.hours),
    schedulingModel: settings.model ?? 'capacity', staffId: resource.person?._id, staffName: resource.person?.name };
}
