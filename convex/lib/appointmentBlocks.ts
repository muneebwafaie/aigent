import { ConvexError, v, type Infer } from 'convex/values';
import type { QueryCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';
import { minute, day } from './appointmentRules';

export const blockFields = v.union(
  v.object({ businessId: v.id('businesses'), kind: v.literal('weekly'), weekday: v.number(), open: v.number(), close: v.number(), timeZone: v.string() }),
  v.object({ businessId: v.id('businesses'), kind: v.literal('time-off'), startsAt: v.number(), endsAt: v.number(), timeZone: v.string(), note: v.string() }),
);
export type AvailabilityBlock = Infer<typeof blockFields>;
export async function availabilityBlocks(ctx: QueryCtx, businessId: Id<'businesses'>) {
  const rows = await ctx.db.query('appointmentAvailability').withIndex('by_business', q => q.eq('businessId', businessId)).take(201);
  if (rows.length > 200) throw new ConvexError('Availability needs owner assistance. Please contact the business.');
  return rows;
}
export function overlapsBlock(start: number, end: number, blocks: { start: number; end: number }[]) {
  return blocks.some(block => block.start < end && block.end > start);
}
// Materialize recurring wall-clock breaks over real instants. Both occurrences of a
// repeated DST hour are closed; a nonexistent wall minute contributes no interval.
export async function blockedIntervals(ctx: QueryCtx, businessId: Id<'businesses'>, start: number, end: number) {
  const rows = await availabilityBlocks(ctx, businessId);
  const result: { start: number; end: number }[] = [];
  const zones = new Map<string, Extract<AvailabilityBlock, { kind: 'weekly' }>[]>();
  for (const row of rows) {
    if (row.kind === 'time-off') {
      if (row.startsAt < end && row.endsAt > start) result.push({ start: row.startsAt, end: row.endsAt });
    } else zones.set(row.timeZone, [...(zones.get(row.timeZone) ?? []), row]);
  }
  for (const [timeZone, breaks] of zones) {
    const formatter = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    let window: { start: number; end: number } | undefined;
    for (let time = Math.floor(start / minute) * minute; time < end; time += minute) {
      const parts = formatter.formatToParts(time);
      const part = (type: string) => parts.find(p => p.type === type)!.value;
      const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(part('weekday'));
      const wallMinute = Number(part('hour')) * 60 + Number(part('minute'));
      if (!breaks.some(b => b.weekday === weekday && wallMinute >= b.open && wallMinute < b.close)) { window = undefined; continue; }
      if (window?.end === time) window.end += minute;
      else { window = { start: time, end: time + minute }; result.push(window); }
    }
  }
  return result;
}
// Owner input is business-local, independent of the browser timezone. Time-off
// endpoints default to the first occurrence; manual entry may choose the second.
export function localAppointmentInstant(input: string, timeZone: string, occurrence: 'first' | 'second' = 'first') {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) throw new ConvexError('Enter a valid local date and time.');
  const nominal = Date.parse(`${input}:00Z`);
  if (!Number.isFinite(nominal) || new Date(nominal).toISOString().slice(0, 16) !== input) throw new ConvexError('Enter a valid local date and time.');
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  let found: number | undefined;
  for (let time = nominal - day; time <= nominal + day; time += minute) {
    const parts = formatter.formatToParts(time);
    const part = (type: string) => parts.find(p => p.type === type)!.value;
    if (`${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}` === input) {
      if (occurrence === 'first') return time;
      found = time;
    }
  }
  if (found !== undefined) return found;
  throw new ConvexError('That local time does not exist in the business time zone. Choose another.');
}
