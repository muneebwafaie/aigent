import { ConvexError, v } from 'convex/values';
import { mutation } from './_generated/server';
import { requireIdentity, requireOwner } from './lib/access';
import { appointmentNow } from './lib/appointmentClock';
import { ownedAppointment } from './appointments';

export const mark = mutation({
  args: { businessId: v.id('businesses'), appointmentId: v.id('appointments'), expectedVersion: v.number(), outcome: v.union(v.literal('completed'), v.literal('no-show')) },
  handler: async (ctx, { businessId, appointmentId, expectedVersion, outcome }) => {
    await requireOwner(ctx, businessId);
    const booking = await ownedAppointment(ctx, businessId, appointmentId);
    if (booking.status === outcome) return appointmentId;
    if (booking.status !== 'confirmed') throw new ConvexError('Only a confirmed appointment can receive an attendance outcome. Terminal outcomes cannot be changed.');
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || (booking.changeVersion ?? 0) !== expectedVersion) throw new ConvexError('This appointment changed in another session. Reload its latest details before trying again.');
    const now = appointmentNow();
    if (now < booking.serviceEndsAt) throw new ConvexError('Record attendance at or after the booked service ends. You can cancel a confirmed appointment separately.');
    const identity = await requireIdentity(ctx);
    if (!identity) throw new ConvexError('Sign in again to record attendance.');
    // Keep the saved interval/resource/commercial/policy history intact. The shared
    // protection predicate retains any remaining buffer for both terminal outcomes.
    await ctx.db.patch('appointments', appointmentId, { status: outcome, changeVersion: expectedVersion + 1, changedBy: 'owner',
      attendanceRecordedAt: now, attendanceRecordedBy: identity._id });
    return appointmentId;
  },
});
