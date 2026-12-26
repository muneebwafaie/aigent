import { ConvexError } from 'convex/values';
import type { QueryCtx } from '../_generated/server';
import type { Doc, Id } from '../_generated/dataModel';
import { calendarMinutes, candidates, hasCapacity, minute, type AppointmentSettings } from './appointmentRules';
import { eligibleStaff, ownedStaff } from './appointmentStaff';

// One shared resource selection for availability and atomic admission. Staff names
// and bindings copied from this result are snapshots, never re-resolved for history.
export async function resourceStarts(ctx: QueryCtx, args: { businessId: Id<'businesses'>; serviceId: Id<'appointmentServices'>;
    settings: AppointmentSettings; date: string; timeZone: string; protectedMinutes: number; staffId?: Id<'appointmentStaff'> }) {
  const { businessId, serviceId, settings, date, timeZone, protectedMinutes, staffId } = args;
  if (staffId) await ownedStaff(ctx, businessId, staffId);
  if (settings.model !== 'staff') {
    if (staffId) throw new ConvexError('Staff selection is unavailable in capacity scheduling.');
    return [{ person: undefined, starts: candidates(date, timeZone, settings, protectedMinutes) }];
  }
  const people = await eligibleStaff(ctx, businessId, serviceId, staffId);
  const calendar = calendarMinutes(date, timeZone);
  return people.map(person => ({ person, starts: candidates(date, timeZone, settings, protectedMinutes, person.hours, calendar) }));
}
export function freeResource(start: number, protectedMinutes: number, settings: AppointmentSettings,
    resources: Awaited<ReturnType<typeof resourceStarts>>, rows: Doc<'appointments'>[]) {
  const end = start + protectedMinutes * minute;
  return resources.find(resource => resource.starts.includes(start) && hasCapacity(start, end, settings.model === 'staff' ? 1 : settings.capacity,
    settings.model === 'staff' ? rows.filter(row => row.staffId === resource.person?._id) : rows));
}
