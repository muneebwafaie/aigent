'use client';

import { useState, type FormEvent } from 'react';
import { useAction, useMutation, usePaginatedQuery, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@/convex/_generated/api';
import type { Id, Doc } from '@/convex/_generated/dataModel';
import type { ServiceDetails } from '@/convex/lib/appointmentRules';
import { OwnerAppointmentChanges, AppointmentChangeHistory } from './appointment-changes';
import { appointmentLink, appointmentTime, attendanceLabel, AppointmentDetails } from './appointment-details';
import { AppointmentConflictReview } from './appointment-conflicts';
import { AppointmentAvailability } from './appointment-availability';
import { ManualAppointment } from './appointment-manual';

import { AppointmentAttendance } from './appointment-attendance';
import { AppointmentPayment } from './appointment-payment';
import { AppointmentStaff } from './appointment-staff';

const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function failure(error: unknown) { return error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to save. Check your connection and owner access, then try again.'; }
function clock(minutes: number) { return `${Math.floor(minutes / 60).toString().padStart(2, '0')}:${(minutes % 60).toString().padStart(2, '0')}`; }
function minutes(value: FormDataEntryValue | null) {
  const input = String(value ?? '');
  if (!/^\d{2}:\d{2}$/.test(input)) return NaN;
  const [hour, minute] = input.split(':').map(Number);
  return minute < 60 ? hour * 60 + minute : NaN;
}
export function AppointmentOwnerPanel({ businessId, recordsOnly = false }: { businessId: Id<'businesses'>; recordsOnly?: boolean }) {
  return <div id="appointment-management">{!recordsOnly && <><div className="desktop-only"><AppointmentSettings businessId={businessId} /></div><AppointmentAvailability businessId={businessId} /><div className="desktop-only"><OwnerServices businessId={businessId} /><StaffSetup businessId={businessId} /></div><ManualAppointment businessId={businessId} /></>}<OwnerAppointments businessId={businessId} /></div>;
}
function StaffSetup({ businessId }: { businessId: Id<'businesses'> }) {
  const settings = useQuery(api.appointments.getSettings, { businessId });
  return settings?.model === 'staff' ? <AppointmentStaff businessId={businessId} /> : null;
}
function AppointmentSettings({ businessId }: { businessId: Id<'businesses'> }) {
  const settings = useQuery(api.appointments.getSettings, { businessId });
  const saveSettings = useMutation(api.appointments.saveSettings);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  if (!settings) return <p>Loading appointment settings…</p>;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); setMessage('');
    try {
      await saveSettings({ businessId, timeZone: String(form.get('timeZone')), model: String(form.get('model')) as 'capacity' | 'staff', capacity: Number(form.get('capacity')),
        durationMinutes: Number(form.get('durationMinutes')), afterBufferMinutes: Number(form.get('afterBufferMinutes')),
        startSpacingMinutes: Number(form.get('startSpacingMinutes')), minimumNoticeMinutes: Number(form.get('minimumNoticeMinutes')), changeCutoffMinutes: Number(form.get('changeCutoffMinutes')), horizonDays: Number(form.get('horizonDays')),
        hours: days.map((_, i) => ({ closed: !form.has(`open-${i}`), open: minutes(form.get(`start-${i}`)), close: minutes(form.get(`end-${i}`)) })) });
      setMessage('Appointment settings saved.');
    } catch (error) { setMessage(failure(error)); } finally { setBusy(false); }
  }
  return <section className="card" aria-label="Appointment settings"><h4>Scheduling model and working hours</h4>
    <p>Choose one model for this business. Capacity uses one shared pool across services. Staff uses eligible individual calendars; visitors choose a person or any available person.</p>
    <p>Changes apply to new bookings immediately. Existing appointments keep their booked details and protected time. <a href="#appointment-records">Review configuration differences and resource conflicts in existing appointments.</a> Switching models is blocked until all appointment commitments and their buffers have finished or been explicitly cancelled.</p>
    <form key={JSON.stringify({ ...settings, hasBookings: undefined })} onSubmit={save}>
      <label htmlFor={`appointment-model-${businessId}`}>Scheduling model</label><select id={`appointment-model-${businessId}`} name="model" defaultValue={settings.model ?? 'capacity'}><option value="capacity">Shared capacity</option><option value="staff">Bookable staff</option></select>
      <p>Shared concurrent capacity applies only in capacity mode.</p>
      <label>Business time zone<input name="timeZone" defaultValue={settings.timeZone} required maxLength={100} /></label>
      <div className="grid">{([
        ['capacity', 'Shared concurrent capacity', 1, 100], ['durationMinutes', 'Default duration (minutes)', 1, 720],
        ['afterBufferMinutes', 'Default after-buffer (minutes)', 0, 720], ['startSpacingMinutes', 'Start-time spacing (minutes)', 5, 240],
        ['changeCutoffMinutes', 'Visitor change cutoff (minutes)', 0, 43200], ['minimumNoticeMinutes', 'Minimum notice (minutes)', 0, 43200], ['horizonDays', 'Booking horizon (days)', 1, 90],
      ] as const).map(([key, label, min, max]) => <label key={key}>{label}<input name={key} type="number" min={min} max={max} defaultValue={settings[key] ?? 60} required /></label>)}</div>
      <p>The visitor change cutoff applies to existing appointments too. Changes stop exactly at appointment start minus this many elapsed minutes; afterward visitors contact you. A zero cutoff stops changes exactly at the start.</p>
      <p>Starts are spaced from each day's opening time. The entire service and after-buffer must finish by closing. Use 24-hour HH:MM times; 24:00 is accepted for closing. Overnight hours are not supported.</p>
      <fieldset><legend>Weekly working hours</legend>{days.map((name, i) => <div key={name} className="appointment-hours">
        <label className="capability-choice"><input type="checkbox" name={`open-${i}`} defaultChecked={!settings.hours[i].closed} />{name} open</label>
        <label>{name} opening<input name={`start-${i}`} defaultValue={clock(settings.hours[i].open)} required pattern="[0-9]{2}:[0-9]{2}" /></label>
        <label>{name} closing<input name={`end-${i}`} defaultValue={clock(settings.hours[i].close)} required pattern="[0-9]{2}:[0-9]{2}" /></label>
      </div>)}</fieldset><div className="actions"><button disabled={busy}>Save appointment settings</button></div>
    </form><p role="status">{message}</p>
  </section>;
}
function OwnerServices({ businessId }: { businessId: Id<'businesses'> }) {
  const services = usePaginatedQuery(api.appointments.ownerServices, { businessId }, { initialNumItems: 20 });
  return <section aria-label="Appointment services"><h4>Services</h4><p>Save drafts, then publish the services visitors may book. Leave duration or buffer blank to use the business default. Fixed combined services can be listed as one service.</p>
    <ServiceEditor businessId={businessId} />{services.results.map(service => <ServiceEditor key={service._id} businessId={businessId} service={service} />)}
    {services.status === 'CanLoadMore' && <button onClick={() => services.loadMore(20)}>Load more services</button>}
  </section>;
}
function ServiceEditor({ businessId, service }: { businessId: Id<'businesses'>; service?: Doc<'appointmentServices'> }) {
  const saveService = useMutation(api.appointments.saveService);
  const publishService = useMutation(api.appointments.publishService);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState(''); const [version, setVersion] = useState(0);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); setMessage('');
    const optional = (key: string) => String(form.get(key)).trim() === '' ? null : Number(form.get(key));
    const details: ServiceDetails = { name: String(form.get('name')), description: String(form.get('description')), pricePaise: Math.round(Number(form.get('price')) * 100), durationMinutes: optional('duration'), afterBufferMinutes: optional('buffer') };
    try { await saveService({ businessId, serviceId: service?._id, details }); if (!service) setVersion(v => v + 1); setMessage('Service draft saved. Publish it to update the website.'); }
    catch (error) { setMessage(failure(error)); } finally { setBusy(false); }
  }
  async function publish(publish: boolean) {
    if (!service) return; setBusy(true); setMessage('');
    try { await publishService({ businessId, serviceId: service._id, publish }); setMessage(publish ? 'Service published.' : 'Service withdrawn. Existing appointments are preserved.'); }
    catch (error) { setMessage(failure(error)); } finally { setBusy(false); }
  }
  return <section className="card" aria-label={service ? `Service: ${service.draft.name}` : 'New service'}>
    <h5>{service ? service.draft.name : 'New service'}</h5>{service && <span className="status">{service.isPublished ? 'Published' : 'Draft only'}</span>}
    <form key={service ? JSON.stringify(service.draft) : version} onSubmit={save}>
      <label>Service name<input name="name" defaultValue={service?.draft.name ?? ''} required maxLength={120} /></label>
      <label>Service description<textarea name="description" defaultValue={service?.draft.description ?? ''} maxLength={2000} /></label>
      <label>Price (INR)<input name="price" type="number" min="0" max="1000000" step="0.01" defaultValue={(service?.draft.pricePaise ?? 0) / 100} required /></label>
      <label>Duration override (minutes)<input name="duration" type="number" min="1" max="720" defaultValue={service?.draft.durationMinutes ?? ''} /></label>
      <label>After-buffer override (minutes)<input name="buffer" type="number" min="0" max="720" defaultValue={service?.draft.afterBufferMinutes ?? ''} /></label>
      <div className="actions"><button disabled={busy}>Save service draft</button></div>
    </form>{service && <div className="actions"><button disabled={busy} onClick={() => void publish(true)}>Publish service</button>{service.isPublished && <button className="secondary" disabled={busy} onClick={() => void publish(false)}>Withdraw service</button>}</div>}
    <p role="status">{message}</p>
  </section>;
}
function OwnerAppointments({ businessId }: { businessId: Id<'businesses'> }) {
  const bookings = usePaginatedQuery(api.appointments.ownerList, { businessId }, { initialNumItems: 20 });
  return <section className="card" id="appointment-records" aria-label="Confirmed appointments"><h4>Confirmed appointments</h4>
    <p>Website bookings confirm immediately. Private links allow changes before the visitor cutoff; share replacements yourself through a contact channel you trust. Nothing is delivered automatically.</p>
    {bookings.status === 'LoadingFirstPage' ? <p>Loading appointments…</p> : !bookings.results.length && <p>No confirmed appointments yet.</p>}
    {bookings.results.map(booking => <OwnerAppointment key={booking.appointmentId} businessId={businessId} booking={booking} />)}
    {bookings.status === 'CanLoadMore' && <button onClick={() => bookings.loadMore(20)}>Load more appointments</button>}
  </section>;
}
type OwnerBooking = ReturnType<typeof usePaginatedQuery<typeof api.appointments.ownerList>>['results'][number];
export function OwnerAppointment({ businessId, booking }: { businessId: Id<'businesses'>; booking: OwnerBooking }) {
  const revoke = useMutation(api.appointments.revokeLink); const reissue = useAction(api.appointmentLinks.reissue);
  const [link, setLink] = useState(''); const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  async function manage(replace: boolean) {
    setBusy(true); setMessage(''); setLink('');
    try {
      if (replace) { const result = await reissue({ businessId, appointmentId: booking.appointmentId }); setLink(appointmentLink(businessId, result.appointmentId, result.token)); setMessage('Replacement link ready. The previous link no longer works. Share this link yourself.'); }
      else { await revoke({ businessId, appointmentId: booking.appointmentId }); setMessage('Private link revoked. Appointment details and status are preserved.'); }
    } catch (error) { setMessage(failure(error)); } finally { setBusy(false); }
  }
  return <article className="card" aria-label={`Appointment for ${booking.visitorName ?? 'Unnamed visitor'}`}><AppointmentDetails appointment={booking} />
    <p>Status: {attendanceLabel(booking.status)}</p>
    <OwnerAppointmentChanges businessId={businessId} booking={booking} /><AppointmentChangeHistory businessId={businessId} appointmentId={booking.appointmentId} timeZone={booking.timeZone} />
    <AppointmentAttendance businessId={businessId} booking={booking} />
    <p>Source: {booking.source} · After-buffer: {booking.afterBufferMinutes} minutes · {booking.status === 'cancelled' ? 'Released interval; former protected end' : 'Protected until'} {appointmentTime(booking.protectedEndsAt, booking.timeZone)}</p>
    <AppointmentConflictReview businessId={businessId} appointmentId={booking.appointmentId} />
    <AppointmentPayment businessId={businessId} appointmentId={booking.appointmentId} />
    <p>{booking.hasPrivateLink ? 'Private appointment link active.' : 'No active private appointment link.'}</p>
    <div className="actions"><button disabled={busy || !booking.hasPrivateLink} className="secondary" onClick={() => void manage(false)}>Revoke private link</button><button disabled={busy} onClick={() => void manage(true)}>Reissue private link</button></div>
    {link && <p><a href={link}>Replacement private appointment link</a></p>}<p role="status">{message}</p>
  </article>;
}
