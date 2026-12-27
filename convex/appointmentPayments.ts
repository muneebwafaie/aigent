import { ConvexError, v } from 'convex/values';
import { paginationOptsValidator } from 'convex/server';
import { mutation, query, type QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { requireIdentity, requireOwner } from './lib/access';
import { appointmentNow } from './lib/appointmentClock';

export const externalMethod = v.union(v.literal('cash'), v.literal('upi'), v.literal('other'));
async function ownedAppointment(ctx: QueryCtx, businessId: Id<'businesses'>, appointmentId: Id<'appointments'>) {
  await requireOwner(ctx, businessId);
  const booking = await ctx.db.get('appointments', appointmentId);
  if (!booking || booking.businessId !== businessId) throw new ConvexError('Appointment unavailable in this business.');
  return booking;
}
export const ownerView = query({
  args: { businessId: v.id('businesses'), appointmentId: v.id('appointments') },
  handler: async (ctx, { businessId, appointmentId }) => {
    const booking = await ownedAppointment(ctx, businessId, appointmentId);
    const receipt = await ctx.db.query('appointmentMoney').withIndex('by_appointment_kind', q => q.eq('appointmentId', appointmentId).eq('kind', 'receipt')).unique();
    const refund = await ctx.db.query('appointmentMoney').withIndex('by_appointment_kind', q => q.eq('appointmentId', appointmentId).eq('kind', 'refund')).unique();
    const collectedPaise = receipt?.amountPaise ?? 0, refundedPaise = refund?.amountPaise ?? 0;
    return { receipt, refund, collectedPaise, refundedPaise, netPaise: collectedPaise - refundedPaise,
      outstandingPaise: receipt || booking.status === 'cancelled' ? 0 : booking.pricePaise, pricePaise: booking.pricePaise, timeZone: booking.timeZone };
  },
});
export const recordReceipt = mutation({
  args: { businessId: v.id('businesses'), appointmentId: v.id('appointments'), requestKey: v.string(), amountPaise: v.number(), method: externalMethod, note: v.string() },
  handler: async (ctx, args) => {
    const booking = await ownedAppointment(ctx, args.businessId, args.appointmentId);
    if (!/^[a-zA-Z0-9_-]{8,100}$/.test(args.requestKey) || args.note.length > 500) throw new ConvexError('Use a valid request key and a note up to 500 characters.');
    if (!Number.isSafeInteger(args.amountPaise) || args.amountPaise <= 0 || args.amountPaise !== booking.pricePaise) throw new ConvexError('Record the full saved service price in integer INR paise. Free services need no payment.');
    const retry = await ctx.db.query('appointmentMoney').withIndex('by_business_request', q => q.eq('businessId', args.businessId).eq('requestKey', args.requestKey)).unique();
    if (retry) {
      if (retry.appointmentId !== args.appointmentId || retry.kind !== 'receipt' || retry.amountPaise !== args.amountPaise || retry.method !== args.method || retry.note !== args.note) throw new ConvexError('This request key was already used with different payment details.');
      return retry._id;
    }
    const existing = await ctx.db.query('appointmentMoney').withIndex('by_appointment_kind', q => q.eq('appointmentId', args.appointmentId).eq('kind', 'receipt')).unique();
    if (existing) throw new ConvexError('A full payment is already recorded for this appointment.');
    const identity = await requireIdentity(ctx);
    if (!identity) throw new ConvexError('Sign in again to record payment.');
    return ctx.db.insert('appointmentMoney', { ...args, kind: 'receipt', currency: 'INR', recordedAt: appointmentNow(), recordedBy: identity._id,
      source: booking.source, serviceId: booking.serviceId, serviceName: booking.serviceName, staffId: booking.staffId, staffName: booking.staffName });
  },
});

export const recordRefund = mutation({
  args: { businessId: v.id('businesses'), appointmentId: v.id('appointments'), receiptId: v.id('appointmentMoney'),
    requestKey: v.string(), amountPaise: v.number(), method: externalMethod, note: v.string(), ownerApproved: v.boolean() },
  handler: async (ctx, args) => {
    const booking = await ownedAppointment(ctx, args.businessId, args.appointmentId);
    const receipt = await ctx.db.get('appointmentMoney', args.receiptId);
    if (!receipt || receipt.kind !== 'receipt' || receipt.businessId !== args.businessId || receipt.appointmentId !== args.appointmentId) throw new ConvexError('Receipt unavailable for this appointment.');
    if (!args.ownerApproved) throw new ConvexError('Explicit owner approval is required to record an external refund.');
    if (!/^[a-zA-Z0-9_-]{8,100}$/.test(args.requestKey) || args.note.length > 500) throw new ConvexError('Use a valid request key and a note up to 500 characters.');
    if (!Number.isSafeInteger(args.amountPaise) || args.amountPaise <= 0 || args.amountPaise !== receipt.amountPaise) throw new ConvexError('Record the full receipt amount in integer INR paise.');
    const retry = await ctx.db.query('appointmentMoney').withIndex('by_business_request', q => q.eq('businessId', args.businessId).eq('requestKey', args.requestKey)).unique();
    if (retry) {
      if (retry.appointmentId !== args.appointmentId || retry.kind !== 'refund' || retry.receiptId !== args.receiptId || retry.amountPaise !== args.amountPaise || retry.method !== args.method || retry.note !== args.note) throw new ConvexError('This request key was already used with different payment details.');
      return retry._id;
    }
    const existing = await ctx.db.query('appointmentMoney').withIndex('by_appointment_kind', q => q.eq('appointmentId', args.appointmentId).eq('kind', 'refund')).unique();
    if (existing) throw new ConvexError('A full refund is already recorded for this appointment.');
    const identity = await requireIdentity(ctx);
    if (!identity) throw new ConvexError('Sign in again to record a refund.');
    return ctx.db.insert('appointmentMoney', { ...args, kind: 'refund', ownerApproved: true, currency: 'INR', recordedAt: appointmentNow(), recordedBy: identity._id,
      source: booking.source, serviceId: booking.serviceId, serviceName: booking.serviceName, staffId: booking.staffId, staffName: booking.staffName });
  },
});
export const ownerLedger = query({
  args: { businessId: v.id('businesses'), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { businessId, paginationOpts }) => {
    await requireOwner(ctx, businessId);
    return ctx.db.query('appointmentMoney').withIndex('by_business_recorded', q => q.eq('businessId', businessId)).order('desc').paginate(paginationOpts);
  },
});
