import { ConvexError, v, type Infer } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import { query, mutation, type QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { requireOwner, requireIdentity } from './lib/access';
import { appointmentNow } from './lib/appointmentClock';
import { calendarMinutes, candidates, effectiveService, hasCapacity, hasProtectedCommitment, localDate, minute, tokenDigest } from './lib/appointmentRules';
import { settingsFor, commitments } from './lib/appointmentAdmission';
import { blockedIntervals, overlapsBlock } from './lib/appointmentBlocks';
import { bookingPolicy } from './lib/appointmentPolicy';
import type { conflictIssueValidator } from './lib/appointmentConflictSchema';

const referenceArgs = { businessId: v.id('businesses'), appointmentId: v.id('appointments') };
async function ownedBooking(ctx: QueryCtx, businessId: Id<'businesses'>, appointmentId: Id<'appointments'>) {
  const booking = await ctx.db.get('appointments', appointmentId);
  if (!booking || booking.businessId !== businessId) throw new ConvexError('Appointment unavailable in this business.');
  return booking;
}
export async function reviewFor(ctx: QueryCtx, businessId: Id<'businesses'>, appointmentId: Id<'appointments'>, now: number) {
  const business = await requireOwner(ctx, businessId);
  const booking = await ownedBooking(ctx, businessId, appointmentId);
  const settings = await settingsFor(ctx, businessId);
  const service = await ctx.db.get('appointmentServices', booking.serviceId);
  const current = service?.businessId === businessId && service.published ? effectiveService(service.published, settings) : null;
  const person = booking.staffId ? await ctx.db.get('appointmentStaff', booking.staffId) : null;
  const staff = person?.businessId === businessId ? person : null;
  const bookedModel = booking.schedulingModel ?? 'capacity';
  const issues: Infer<typeof conflictIssueValidator>[] = [];
  // The shared scan owns lifecycle protection (including future attendance buffers).
  const committed = hasProtectedCommitment(booking, now) ? await commitments(ctx, businessId, Math.max(booking.startsAt, now), booking.protectedEndsAt) : [];
  const active = committed.some(row => row._id === booking._id);
  let overlaps: { id: Id<'appointments'>; startsAt: number; protectedEndsAt: number }[] = [];
  let resourceBlocks: { start: number; end: number }[] = [];
  if (active) {
    if (!current) issues.push({ kind: 'service', severity: 'review', message: 'This service is no longer published. The booked service remains confirmed.' });
    else {
      if (booking.durationMinutes !== current.durationMinutes) issues.push({ kind: 'duration', severity: 'review', message: `Service duration: booked ${booking.durationMinutes} minutes; current ${current.durationMinutes} minutes.` });
      if (booking.afterBufferMinutes !== current.afterBufferMinutes) issues.push({ kind: 'buffer', severity: 'review', message: `After-buffer: booked ${booking.afterBufferMinutes} minutes; current ${current.afterBufferMinutes} minutes.` });
      if (booking.pricePaise !== current.pricePaise) {
        const money = (paise: number) => `₹${(paise / 100).toFixed(2)}`;
        issues.push({ kind: 'price', severity: 'review', message: `Price: booked ${money(booking.pricePaise)}; current ${money(current.pricePaise)}.` });
      }
      if (booking.serviceName !== current.name || booking.serviceDescription !== current.description) issues.push({ kind: 'service', severity: 'review', message: 'Published service name or description differs from the booked service details.' });
    }
    if (booking.timeZone !== business.timeZone) issues.push({ kind: 'timeZone', severity: 'review', message: `Time zone: booked ${booking.timeZone}; current ${business.timeZone}. The booked UTC interval is unchanged.` });
    // Start spacing, notice and horizon govern new admission, not the validity of
    // an existing commitment. Reuse the same working-window rule with every start.
    const date = localDate(booking.startsAt, business.timeZone);
    const calendar = calendarMinutes(date, business.timeZone);
    const protectedMinutes = (booking.protectedEndsAt - booking.startsAt) / minute;
    const fitsHours = candidates(date, business.timeZone,
      { ...settings, startSpacingMinutes: 1 }, protectedMinutes, settings.hours, calendar).includes(booking.startsAt);
    if (!fitsHours) issues.push({ kind: 'hours', severity: 'resource', message: 'The full booked interval is outside current business working hours.' });
    resourceBlocks = await blockedIntervals(ctx, businessId, booking.startsAt, booking.protectedEndsAt);
    if (overlapsBlock(booking.startsAt, booking.protectedEndsAt, resourceBlocks)) {
      issues.push({ kind: 'blocks', severity: 'resource', message: 'The full booked interval overlaps a current break or time off.' });
    }
    if (bookedModel !== (settings.model ?? 'capacity')) issues.push({ kind: 'model', severity: 'resource', message: 'The booked resource model differs from the current scheduling model. The original commitment has not been converted.' });
    if (bookedModel === 'staff') {
      if (!staff) issues.push({ kind: 'staff', severity: 'resource', message: 'The booked staff member is unavailable in this business. The original assignment remains reserved.' });
      else {
        if (!staff.active) issues.push({ kind: 'staffRemoved', severity: 'resource', message: 'The booked staff member has been removed from new bookings.' });
        if (!staff.serviceIds.includes(booking.serviceId)) issues.push({ kind: 'staffEligibility', severity: 'resource', message: 'The booked staff member is no longer eligible for this service.' });
        if (!candidates(date, business.timeZone, { ...settings, hours: staff.hours, startSpacingMinutes: 1 },
          protectedMinutes, staff.hours, calendar).includes(booking.startsAt)) {
          issues.push({ kind: 'staffHours', severity: 'resource', message: 'The full booked interval is outside current booked staff working hours.' });
        }
      }
    }
    const rows = committed.filter(row => row._id !== booking._id &&
        (row.schedulingModel ?? 'capacity') === bookedModel && (bookedModel === 'capacity' || row.staffId === booking.staffId));
    overlaps = rows.map(row => ({ id: row._id, startsAt: row.startsAt, protectedEndsAt: row.protectedEndsAt }));
    if (bookedModel === (settings.model ?? 'capacity') && !hasCapacity(booking.startsAt, booking.protectedEndsAt, bookedModel === 'staff' ? 1 : settings.capacity, rows)) {
      issues.push(bookedModel === 'staff'
        ? { kind: 'staffOverlap', severity: 'resource', message: "Preserved commitments overlap on the booked staff member's calendar." }
        : { kind: 'capacity', severity: 'resource', message: `Preserved commitments exceed current shared capacity of ${settings.capacity}.` });
    }
  }
  const policy = bookingPolicy(settings, business.timeZone, staff?.hours);
  const retainedInterval = { startsAt: booking.startsAt, serviceEndsAt: booking.serviceEndsAt, protectedEndsAt: booking.protectedEndsAt,
    timeZone: booking.timeZone, schedulingModel: bookedModel, staffId: booking.staffId, staffName: booking.staffName };
  // A standard digest bounds the review key; this contains no private-link material.
  const staffState = staff ? { id: staff._id, name: staff.name, active: staff.active, serviceIds: staff.serviceIds, hours: staff.hours } : null;
  const reviewKey = await tokenDigest(JSON.stringify({ policy, current, issues, overlaps, staffState, retainedInterval, resourceBlocks,
    appointmentId, startsAt: booking.startsAt, protectedEndsAt: booking.protectedEndsAt }));
  const acknowledgement = await ctx.db.query('appointmentConflictReviews').withIndex('by_review', q =>
    q.eq('businessId', businessId).eq('appointmentId', appointmentId).eq('reviewKey', reviewKey)).first();
  return { issues, reviewKey, acknowledged: !!acknowledgement, bookingPolicy: booking.bookingPolicy ?? null, active,
    currentPolicy: policy, retainedInterval, resourceBlocks,
    resourceConflict: issues.some(issue => issue.severity === 'resource') };
}

export const inspect = query({
  args: { ...referenceArgs, currentMinute: v.number() },
  handler: (ctx, args) => {
    if (!Number.isSafeInteger(args.currentMinute)) throw new ConvexError('Use a valid current minute.');
    return reviewFor(ctx, args.businessId, args.appointmentId, args.currentMinute);
  },
});
export const acknowledge = mutation({
  args: { ...referenceArgs, reviewKey: v.string(), note: v.string(), keepCommitment: v.boolean() },
  handler: async (ctx, { businessId, appointmentId, reviewKey, note: input, keepCommitment }) => {
    const review = await reviewFor(ctx, businessId, appointmentId, appointmentNow());
    const note = input.trim();
    if (!keepCommitment || !note || note.length > 1000) throw new ConvexError('Confirm that the full booking is retained and enter a review note of 1–1000 characters.');
    if (reviewKey !== review.reviewKey) throw new ConvexError('The booking or configuration changed. Review the current differences before acknowledging.');
    if (!review.issues.length) throw new ConvexError('There are no current configuration differences to acknowledge.');
    if (review.acknowledged) return;
    const identity = await requireIdentity(ctx);
    if (!identity) throw new ConvexError('Sign in again to continue.');
    await ctx.db.insert('appointmentConflictReviews', { businessId, appointmentId, reviewKey, note,
      acknowledgedAt: appointmentNow(), acknowledgedBy: identity._id, issues: review.issues,
      retainedInterval: review.retainedInterval, currentPolicy: review.currentPolicy, resourceBlocks: review.resourceBlocks });
  },
});
export const history = query({
  args: { ...referenceArgs, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, appointmentId, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    await ownedBooking(ctx, businessId, appointmentId);
    const result = await ctx.db.query('appointmentConflictReviews').withIndex('by_appointment', q =>
      q.eq('businessId', businessId).eq('appointmentId', appointmentId)).order('desc').paginate(paginationOpts);
    return { ...result, page: result.page.map(row => ({ id: row._id, note: row.note, acknowledgedAt: row.acknowledgedAt,
      acknowledgedBy: row.acknowledgedBy, issues: row.issues, retainedInterval: row.retainedInterval, currentPolicy: row.currentPolicy, resourceBlocks: row.resourceBlocks ?? [] })) };
  },
});
