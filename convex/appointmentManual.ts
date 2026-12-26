import { mutation } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { requireOwner } from './lib/access';
import { admitAppointment } from './lib/appointmentAdmission';
import { localAppointmentInstant } from './lib/appointmentBlocks';

export const book = mutation({
  args: { businessId: v.id('businesses'), serviceId: v.id('appointmentServices'), source: v.union(v.literal('phone'), v.literal('walk-in')),
    staffId: v.optional(v.id('appointmentStaff')),
    localStartsAt: v.string(), occurrence: v.optional(v.union(v.literal('first'), v.literal('second'))),
    visitorName: v.optional(v.string()), phone: v.optional(v.string()) },
  handler: async (ctx, { businessId, serviceId, staffId, source, localStartsAt, occurrence, visitorName: input, phone: inputPhone }) => {
    const business = await requireOwner(ctx, businessId);
    const service = await ctx.db.get('appointmentServices', serviceId);
    if (!service || service.businessId !== businessId) throw new ConvexError('Service unavailable in this business.');
    if (!service.published) throw new ConvexError('Publish the service before entering an appointment.');
    const visitorName = input?.trim() || undefined;
    const phone = inputPhone?.trim().replace(/[\s()-]/g, '') || undefined;
    if ((visitorName && visitorName.length > 120) || (phone && !/^\+?\d{7,15}$/.test(phone))) throw new ConvexError('Use a name up to 120 characters and a phone number with 7–15 digits, or leave these details blank.');
    const startsAt = localAppointmentInstant(localStartsAt, business.timeZone, occurrence);
    const snapshot = await admitAppointment(ctx, { businessId, serviceId, staffId, timeZone: business.timeZone, service: service.published, startsAt });
    const website = await ctx.db.query('websites').withIndex('by_business', q => q.eq('businessId', businessId)).unique();
    const content = website?.published ?? website?.draft;
    // No bearer is created or sent automatically. Owners may explicitly reissue a
    // private link using the same separately authorized controls as website records.
    return ctx.db.insert('appointments', { businessId, serviceId, source, status: 'confirmed',
      businessName: content?.title ?? business.name, businessContact: content?.contact ?? '', ...snapshot, visitorName, phone });
  },
});
