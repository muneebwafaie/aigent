import type { Infer } from 'convex/values';
import type { bookingPolicyValidator } from './appointmentConflictSchema';
import type { AppointmentSettings, hoursValidator } from './appointmentRules';

// Explicit fields exclude document IDs and private backend context from the snapshot.
export function bookingPolicy(settings: AppointmentSettings, timeZone: string, staffHours?: Infer<typeof hoursValidator>): Infer<typeof bookingPolicyValidator> {
  return { model: settings.model ?? 'capacity', timeZone, capacity: settings.capacity,
    durationMinutes: settings.durationMinutes, afterBufferMinutes: settings.afterBufferMinutes,
    startSpacingMinutes: settings.startSpacingMinutes, minimumNoticeMinutes: settings.minimumNoticeMinutes,
    horizonDays: settings.horizonDays, hours: settings.hours, ...(staffHours ? { staffHours } : {}) };
}
