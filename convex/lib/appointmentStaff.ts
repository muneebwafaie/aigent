import { ConvexError } from 'convex/values';
import type { QueryCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';

export async function ownedStaff(ctx: QueryCtx, businessId: Id<'businesses'>, staffId: Id<'appointmentStaff'>) {
  const staff = await ctx.db.get('appointmentStaff', staffId);
  if (!staff || staff.businessId !== businessId) throw new ConvexError('Staff unavailable in this business.');
  return staff;
}
export async function activeStaff(ctx: QueryCtx, businessId: Id<'businesses'>) {
  const rows = await ctx.db.query('appointmentStaff').withIndex('by_active', q => q.eq('businessId', businessId).eq('active', true)).take(101);
  if (rows[100]) throw new ConvexError('Staff availability needs owner assistance. Please contact the business.');
  return rows;
}
export async function eligibleStaff(ctx: QueryCtx, businessId: Id<'businesses'>, serviceId: Id<'appointmentServices'>, staffId?: Id<'appointmentStaff'>) {
  const staff = staffId ? [await ownedStaff(ctx, businessId, staffId)] : await activeStaff(ctx, businessId);
  return staff.filter(person => person.active && person.serviceIds.includes(serviceId));
}
