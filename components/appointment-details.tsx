import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';

export type AppointmentView = Omit<NonNullable<FunctionReturnType<typeof api.appointments.privateView>>, 'changeCutoffAt'>;
export function servicePrice(durationMinutes: number, pricePaise: number) {
  return `${durationMinutes} minutes · ${new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(pricePaise / 100)}`;
}
export function appointmentTime(instant: number, timeZone: string) {
  const local = new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' }).format(instant);
  const offset = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(instant).find(part => part.type === 'timeZoneName')!.value;
  return `${local} ${offset}`;
}
export function appointmentLink(businessId: string, appointmentId: string, token: string) {
  return `/appointment#${new URLSearchParams({ businessId, appointmentId, token })}`;
}
export function attendanceLabel(status: AppointmentView['status']) {
  return { confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', 'no-show': 'No-show' }[status];
}
export function AppointmentDetails({ appointment }: { appointment: AppointmentView }) {
  return <><p>Attendance: {attendanceLabel(appointment.status)}</p><dl><dt>Business</dt><dd>{appointment.businessName}</dd><dt>Service</dt><dd>{appointment.serviceName}</dd>
    {appointment.staffName && <><dt>Staff</dt><dd>{appointment.staffName}</dd></>}
    {appointment.serviceDescription && <><dt>Service details</dt><dd>{appointment.serviceDescription}</dd></>}
    <dt>Duration and price</dt><dd>{servicePrice(appointment.durationMinutes, appointment.pricePaise)}</dd>
    <dt>Starts</dt><dd>{appointmentTime(appointment.startsAt, appointment.timeZone)}</dd>
    <dt>Service ends</dt><dd>{appointmentTime(appointment.serviceEndsAt, appointment.timeZone)}</dd>
    <dt>Time zone</dt><dd>{appointment.timeZone}</dd><dt>Visitor</dt><dd>{appointment.visitorName ?? 'Not provided'}</dd><dt>Phone</dt><dd>{appointment.phone ?? 'Not provided'}</dd>
    {appointment.businessContact && <><dt>Contact the business</dt><dd>{appointment.businessContact}</dd></>}
  </dl></>;
}
