import { ConvexError, v, type Infer } from 'convex/values';

export const minute = 60_000;
export const day = 24 * 60 * minute;
export const hoursValidator = v.array(v.object({ closed: v.boolean(), open: v.number(), close: v.number() }));
export const schedulingModel = v.union(v.literal('capacity'), v.literal('staff'));
export const settingsFields = {
  changeCutoffMinutes: v.optional(v.number()),
  capacity: v.number(), durationMinutes: v.number(), afterBufferMinutes: v.number(),
  startSpacingMinutes: v.number(), minimumNoticeMinutes: v.number(), horizonDays: v.number(), hours: hoursValidator,
};
export const serviceValidator = v.object({
  name: v.string(), description: v.string(), pricePaise: v.number(),
  durationMinutes: v.union(v.number(), v.null()), afterBufferMinutes: v.union(v.number(), v.null()),
});
export type ServiceDetails = Infer<typeof serviceValidator>;
export type AppointmentSettings = { changeCutoffMinutes?: number; model?: 'capacity' | 'staff'; capacity: number; durationMinutes: number; afterBufferMinutes: number; startSpacingMinutes: number; minimumNoticeMinutes: number; horizonDays: number; hours: Infer<typeof hoursValidator> };
export const bookingArgs = {
  businessId: v.id('businesses'), hostname: v.string(), serviceId: v.id('appointmentServices'),
  startsAt: v.number(), visitorName: v.string(), phone: v.string(), staffId: v.optional(v.id('appointmentStaff')),
};
export function defaultSettings(): AppointmentSettings {
  return { changeCutoffMinutes: 60, model: 'capacity', capacity: 1, durationMinutes: 30, afterBufferMinutes: 0, startSpacingMinutes: 15, minimumNoticeMinutes: 60, horizonDays: 30,
    hours: Array.from({ length: 7 }, (_, i) => ({ closed: i === 0, open: 540, close: 1020 })) };
}
function integer(value: number, min: number, max: number) { return Number.isInteger(value) && value >= min && value <= max; }
export function validateSettings(settings: AppointmentSettings, timeZone: string) {
  try { new Intl.DateTimeFormat('en-GB', { timeZone }).format(0); }
  catch { throw new ConvexError('Choose a valid IANA time zone, such as Asia/Kolkata.'); }
  if (!integer(settings.changeCutoffMinutes ?? 60, 0, 43_200)) throw new ConvexError('Choose a visitor change cutoff of 0–43200 minutes.');
  if (!timeZone.trim() || timeZone.length > 100 || !integer(settings.capacity, 1, 100) || !integer(settings.durationMinutes, 1, 720) ||
      !integer(settings.afterBufferMinutes, 0, 720) || !integer(settings.startSpacingMinutes, 5, 240) ||
      !integer(settings.minimumNoticeMinutes, 0, 43_200) || !integer(settings.horizonDays, 1, 90) ||
      settings.hours.length !== 7 || settings.hours.some(h => !integer(h.open, 0, 1439) || !integer(h.close, 1, 1440) || h.open >= h.close)) {
    throw new ConvexError('Check capacity (1–100), duration (1–720), buffer (0–720), spacing (5–240), notice (0–43200), horizon (1–90) and daily opening/closing times.');
  }
}
export function validateService(details: ServiceDetails) {
  const result = { ...details, name: details.name.trim(), description: details.description.trim() };
  if (!result.name || result.name.length > 120 || result.description.length > 2000 || !integer(result.pricePaise, 0, 100_000_000) ||
      (result.durationMinutes !== null && !integer(result.durationMinutes, 1, 720)) ||
      (result.afterBufferMinutes !== null && !integer(result.afterBufferMinutes, 0, 720))) {
    throw new ConvexError('Use a service name up to 120 characters, description up to 2,000, a valid price, duration (1–720) and buffer (0–720).');
  }
  return result;
}
export function effectiveService(service: ServiceDetails, settings: AppointmentSettings) {
  return { ...service, durationMinutes: service.durationMinutes ?? settings.durationMinutes, afterBufferMinutes: service.afterBufferMinutes ?? settings.afterBufferMinutes };
}
export function localDate(startsAt: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(startsAt);
  const part = (key: string) => parts.find(p => p.type === key)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
// Convert each real minute once per request. Reuse across staff calendars; DST gaps
// disappear and repeated wall times remain separate instants.
export function calendarMinutes(date: string, timeZone: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ConvexError('Choose a valid appointment date.');
  const midnight = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== date) throw new ConvexError('Choose a valid appointment date.');
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const result: { time: number; wallMinute: number }[] = [];
  for (let time = midnight - 14 * 60 * minute; time < midnight + 38 * 60 * minute; time += minute) {
    const parts = formatter.formatToParts(time);
    const part = (key: string) => parts.find(p => p.type === key)!.value;
    if (`${part('year')}-${part('month')}-${part('day')}` === date) result.push({ time, wallMinute: Number(part('hour')) * 60 + Number(part('minute')) });
  }
  return result;
}
export function candidates(date: string, timeZone: string, settings: AppointmentSettings, protectedMinutes: number,
    resourceHours = settings.hours, calendar = calendarMinutes(date, timeZone)) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const hours = settings.hours[weekday];
  const resource = resourceHours[weekday];
  if (hours.closed || resource.closed) return [];
  const windows: { start: number; end: number }[] = [];
  const starts: number[] = [];
  for (const { time, wallMinute } of calendar) {
    if (wallMinute < Math.max(hours.open, resource.open) || wallMinute >= Math.min(hours.close, resource.close)) continue;
    const last = windows.at(-1);
    if (last?.end === time) last.end += minute;
    else windows.push({ start: time, end: time + minute });
    if ((wallMinute - hours.open) % settings.startSpacingMinutes === 0) starts.push(time);
  }
  return starts.filter(start => windows.some(window => start >= window.start && start + protectedMinutes * minute <= window.end));
}
export function withinNotice(startsAt: number, now: number, settings: AppointmentSettings) {
  return startsAt >= now + settings.minimumNoticeMinutes * minute && startsAt <= now + settings.horizonDays * day;
}
export function hasCapacity(start: number, end: number, capacity: number, commitments: { startsAt: number; protectedEndsAt: number }[]) {
  const events: [number, number][] = [[start, 1], [end, -1]];
  for (const booking of commitments) if (booking.startsAt < end && booking.protectedEndsAt > start) {
    events.push([Math.max(start, booking.startsAt), 1], [Math.min(end, booking.protectedEndsAt), -1]);
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let occupied = 0;
  for (const [, change] of events) { occupied += change; if (occupied > capacity) return false; }
  return true;
}
export async function tokenDigest(token: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

// Only explicit cancellation releases a saved interval early. Terminal attendance
// still protects the remaining after-buffer; all intervals end half-open.
export function hasProtectedCommitment(booking: { status: string; protectedEndsAt: number }, at: number): boolean {
  return booking.status !== 'cancelled' && booking.protectedEndsAt > at;
}
