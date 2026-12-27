'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, usePaginatedQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@/convex/_generated/api';
import type { Doc, Id } from '@/convex/_generated/dataModel';
import { defaultSettings } from '@/convex/lib/appointmentRules';

const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const clock = (minutes: number) => `${Math.floor(minutes / 60).toString().padStart(2, '0')}:${(minutes % 60).toString().padStart(2, '0')}`;
function minutes(value: FormDataEntryValue | null) {
  const input = String(value ?? ''); if (!/^\d{2}:\d{2}$/.test(input)) return NaN;
  const [hour, minute] = input.split(':').map(Number); return minute < 60 ? hour * 60 + minute : NaN;
}
export function AppointmentStaff({ businessId }: { businessId: Id<'businesses'> }) {
  const people = usePaginatedQuery(api.appointmentStaff.ownerList, { businessId }, { initialNumItems: 20 });
  const services = usePaginatedQuery(api.appointments.ownerServices, { businessId }, { initialNumItems: 100 });
  return <section aria-label="Bookable staff"><h4>Bookable staff</h4><p>Staff records create bookable calendars only. They grant no login or dashboard access. Names of active eligible staff appear on your published booking form in staff mode.</p>
    <p>Staff hours use the business time zone and narrow its working hours. Existing bookings keep their assigned person, name and protected time when you edit or remove staff.</p>
    <StaffEditor businessId={businessId} services={services.results} />
    {people.results.map(person => <StaffEditor key={person._id} businessId={businessId} person={person} services={services.results} />)}
    {people.status === 'CanLoadMore' && <button onClick={() => people.loadMore(20)}>Load more staff</button>}
    {services.status === 'CanLoadMore' && <button onClick={() => services.loadMore(100)}>Load more eligible services</button>}
  </section>;
}
function StaffEditor({ businessId, person, services }: { businessId: Id<'businesses'>; person?: Doc<'appointmentStaff'>; services: Doc<'appointmentServices'>[] }) {
  const save = useMutation(api.appointmentStaff.save); const remove = useMutation(api.appointmentStaff.remove);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState(''); const [version, setVersion] = useState(0);
  const hours = person?.hours ?? defaultSettings().hours;
  const failure = (error: unknown) => error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to save staff. Check your connection and owner access.';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); setMessage('');
    try {
      // Preserve choices from service pages not currently loaded in this editor.
      const unloaded = person?.serviceIds.filter(id => !services.some(service => service._id === id)) ?? [];
      await save({ businessId, staffId: person?._id, name: String(form.get('name')), active: form.has('active'),
        serviceIds: [...unloaded, ...form.getAll('services').map(id => String(id) as Id<'appointmentServices'>)],
        hours: days.map((_, i) => ({ closed: !form.has(`open-${i}`), open: minutes(form.get(`start-${i}`)), close: minutes(form.get(`end-${i}`)) })) });
      if (!person) setVersion(value => value + 1); setMessage('Bookable staff saved. Existing appointments are preserved.');
    } catch (error) { setMessage(failure(error)); } finally { setBusy(false); }
  }
  async function deactivate() {
    if (!person) return; setBusy(true); setMessage('');
    try { await remove({ businessId, staffId: person._id }); setMessage('Staff removed from new bookings. Existing appointments are preserved.'); }
    catch (error) { setMessage(failure(error)); } finally { setBusy(false); }
  }
  return <section className="card" aria-label={person ? `Staff: ${person.name}` : 'New bookable staff'}><h5>{person?.name ?? 'New bookable staff'}</h5>
    {person && <p>{person.active ? 'Available for eligible bookings' : 'Removed from new bookings'}</p>}
    <form key={person ? JSON.stringify(person) : version} onSubmit={submit}>
      <label>Staff name<input name="name" required maxLength={120} defaultValue={person?.name ?? ''} /></label>
      <label className="capability-choice"><input type="checkbox" name="active" defaultChecked={person?.active ?? true} />Available for new bookings</label>
      <fieldset><legend>Eligible services</legend>{!services.length && <p>Save a service first, then select it here. Only published services can be booked online.</p>}
        {services.map(service => <label className="capability-choice" key={service._id}><input type="checkbox" name="services" value={service._id} defaultChecked={person?.serviceIds.includes(service._id) ?? false} />{service.draft.name}</label>)}
      </fieldset>
      <fieldset><legend>Staff weekly hours</legend>{days.map((name, i) => <div key={name} className="appointment-hours">
        <label className="capability-choice"><input type="checkbox" name={`open-${i}`} defaultChecked={!hours[i].closed} />{name} open</label>
        <label>{name} opening<input name={`start-${i}`} defaultValue={clock(hours[i].open)} required pattern="[0-9]{2}:[0-9]{2}" /></label>
        <label>{name} closing<input name={`end-${i}`} defaultValue={clock(hours[i].close)} required pattern="[0-9]{2}:[0-9]{2}" /></label>
      </div>)}</fieldset><button disabled={busy}>Save bookable staff</button>
    </form>{person?.active && <button className="secondary" disabled={busy} onClick={() => void deactivate()}>Remove from new bookings</button>}<p role="status">{message}</p>
  </section>;
}
