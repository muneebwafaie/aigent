'use client';

import { Component, useEffect, useState, type ReactNode, type FormEvent } from 'react';
import { useAction, usePaginatedQuery, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { day, localDate } from '@/convex/lib/appointmentRules';
import { AppointmentDetails, appointmentLink, servicePrice } from './appointment-details';

type Context = { businessId: Id<'businesses'>; hostname: string };
type Service = FunctionReturnType<typeof api.appointments.catalog>['page'][number];
type Access = { appointmentId: Id<'appointments'>; token: string };
export function AppointmentBooking({ business }: { business: Context }) {
  return <BookingError><Booking business={business} /></BookingError>;
}
function Booking({ business }: { business: Context }) {
  const catalog = usePaginatedQuery(api.appointments.catalog, business, { initialNumItems: 20 });
  const [selected, setSelected] = useState<Id<'appointmentServices'> | null>(null);
  const [confirmation, setConfirmation] = useState<Access | null>(null);
  const service = catalog.results.find(s => s.serviceId === selected);
  if (confirmation) return <Confirmation businessId={business.businessId} access={confirmation} />;
  return <section className="appointment-booking" aria-label="Book an appointment"><h3>Book an appointment</h3><p>Choose one service for one visitor. Confirm immediately and pay the business in person, if there is a charge.</p>
    {catalog.status === 'LoadingFirstPage' ? <p role="status">Loading services…</p> : !catalog.results.length && <p>No services are available for online booking. Please contact the business directly.</p>}
    <div className="grid">{catalog.results.map(item => <article className="card" key={item.serviceId}><h4>{item.name}</h4><p>{item.description}</p><p>{servicePrice(item.durationMinutes, item.pricePaise)}</p><button aria-pressed={selected === item.serviceId} onClick={() => setSelected(item.serviceId)}>Choose {item.name}</button></article>)}</div>
    {catalog.status === 'CanLoadMore' && <button onClick={() => catalog.loadMore(20)}>More services</button>}
    {service && <BookingForm key={service.serviceId} business={business} service={service} confirmed={setConfirmation} />}
  </section>;
}
function BookingForm({ business, service, confirmed }: { business: Context; service: Service; confirmed: (access: Access) => void }) {
  const [staffId, setStaffId] = useState<Id<'appointmentStaff'> | undefined>();
  const options = useQuery(api.appointments.staffOptions, { ...business, serviceId: service.serviceId });
  const [date, setDate] = useState(() => localDate(Date.now(), service.timeZone));
  const [currentMinute, setCurrentMinute] = useState(() => Math.ceil(Date.now() / 60_000) * 60_000);
  const [start, setStart] = useState<number | null>(null);
  const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  const book = useAction(api.appointmentLinks.book);
  const slots = useQuery(api.appointments.availability, date ? { ...business, serviceId: service.serviceId, date, currentMinute, staffId } : 'skip');
  useEffect(() => {
    if (options && staffId && (options.model !== 'staff' || !options.staff.some(person => person.staffId === staffId))) { setStaffId(undefined); setStart(null); }
  }, [options, staffId]);
  useEffect(() => {
    const timer = setInterval(() => setCurrentMinute(Math.ceil(Date.now() / 60_000) * 60_000), 15_000);
    return () => clearInterval(timer);
  }, []);
  const timeFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: service.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const offsetFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: service.timeZone, timeZoneName: 'shortOffset' });
  const offset = (instant: number) => offsetFormatter.formatToParts(instant).find(p => p.type === 'timeZoneName')!.value;
  const label = (instant: number) => {
    const zone = offset(instant);
    // Keep offsets near transitions even when the other occurrence is already full.
    const nearTransition = offset(instant - day) !== zone || offset(instant + day) !== zone;
    return nearTransition ? `${timeFormatter.format(instant)} ${zone}` : timeFormatter.format(instant);
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (start === null) return; const form = new FormData(event.currentTarget); setBusy(true); setMessage('');
    try { confirmed(await book({ ...business, serviceId: service.serviceId, startsAt: start, staffId, visitorName: String(form.get('visitorName')), phone: String(form.get('phone')) })); }
    catch (error) { setMessage(error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to confirm. Check your connection and try again.'); setStart(null); }
    finally { setBusy(false); }
  }
  return <form className="card" onSubmit={submit}><h4>Choose a time for {service.name}</h4><p>All dates and times use {service.timeZone}.</p>
    {options?.model === 'staff' && <><label htmlFor={`appointment-staff-${service.serviceId}`}>Choose staff</label><select id={`appointment-staff-${service.serviceId}`} value={staffId ?? ''} onChange={event => { setStaffId(event.target.value ? event.target.value as Id<'appointmentStaff'> : undefined); setStart(null); }}><option value="">Any available person</option>{options.staff.map(person => <option key={person.staffId} value={person.staffId}>{person.name}</option>)}</select></>}
    <label>Appointment date<input type="date" value={date} required onChange={event => { setDate(event.target.value); setStart(null); }} /></label>
    <fieldset disabled={busy}><legend>Available starts</legend>{slots === undefined ? <p role="status">Checking availability…</p> : !slots.length ? <p>No available times on this date. Choose another date or contact the business.</p> : <div className="actions">{slots.map(slot => <button type="button" className={start === slot ? '' : 'secondary'} key={slot} aria-pressed={start === slot} onClick={() => setStart(slot)}>{label(slot)}</button>)}</div>}</fieldset>
    <label>Your name<input name="visitorName" autoComplete="name" required maxLength={120} /></label>
    <label>Phone number<input name="phone" type="tel" autoComplete="tel" required maxLength={30} /></label>
    <p>No account or phone verification is needed. Save the private link shown after confirmation. No link is sent automatically.</p>
    <button disabled={busy || start === null || !slots?.includes(start)}>{busy ? 'Confirming…' : 'Confirm appointment'}</button><p role="status">{message}</p>
  </form>;
}
function Confirmation({ businessId, access }: { businessId: Id<'businesses'>; access: Access }) {
  const appointment = useQuery(api.appointments.privateView, { businessId, ...access });
  if (appointment === undefined) return <p role="status">Loading confirmation…</p>;
  if (!appointment) return <p>Your private link is unavailable. Contact the business to view your booking.</p>;
  return <section className="card appointment-confirmation" aria-label="Appointment confirmation"><h3>{appointment.status === 'cancelled' ? 'Appointment cancelled' : 'Appointment confirmed'}</h3><AppointmentDetails appointment={appointment} />
    <p><a href={appointmentLink(businessId, access.appointmentId, access.token)}>Save your private appointment link</a></p><p>Keep this link private. Anyone with it can view and manage this appointment before the visitor cutoff. No message has been sent.</p></section>;
}
class BookingError extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <section><h3>Booking unavailable</h3><p>Online availability could not be loaded. Please contact the business or reload to try again.</p></section> : this.props.children; }
}
