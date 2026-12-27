'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, usePaginatedQuery, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { FunctionReturnType } from 'convex/server';
import type { Id } from '@/convex/_generated/dataModel';
import { api } from '@/convex/_generated/api';
import { day, localDate, minute } from '@/convex/lib/appointmentRules';
import { appointmentTime, type AppointmentView } from './appointment-details';

type PrivateBooking = NonNullable<FunctionReturnType<typeof api.appointments.privateView>>;
type Access = { businessId: string; appointmentId: string; token: string };
type Slots = FunctionReturnType<typeof api.appointmentChanges.privateAvailability> | undefined;
function failure(error: unknown) { return error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to change the appointment. Check your connection and reload its latest details.'; }
function useClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  return now;
}
export function VisitorAppointmentChanges({ access, booking }: { access: Access; booking: PrivateBooking }) {
  const cancel = useMutation(api.appointmentChanges.cancel);
  const reschedule = useMutation(api.appointmentChanges.reschedule);
  const now = useClock();
  const [date, setDate] = useState(() => localDate(booking.startsAt, booking.timeZone));
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  const allowed = booking.status === 'confirmed' && now < booking.changeCutoffAt;
  const slots = useQuery(api.appointmentChanges.privateAvailability, allowed && date ? { ...access, date, currentMinute: Math.floor(now / minute) * minute } : 'skip');
  async function change(startsAt?: number) {
    setBusy(true); setMessage('');
    try {
      const args = { ...access, expectedVersion: booking.changeVersion };
      if (startsAt === undefined) await cancel(args);
      else { await reschedule({ ...args, startsAt }); setMessage('Appointment rescheduled. Your private link still works.'); }
    } catch (error) { setMessage(failure(error)); } finally { setBusy(false); }
  }
  if (booking.status !== 'confirmed') return <p>{booking.status === 'cancelled' ? 'This appointment no longer reserves time. Contact the business to arrange another appointment.' : 'This appointment can no longer be changed. Contact the business for help.'}</p>;
  if (!allowed) return <p>The visitor change cutoff has passed. Contact the business to cancel or reschedule.</p>;
  return <section aria-label="Manage appointment"><p>You may cancel or reschedule before {appointmentTime(booking.changeCutoffAt, booking.timeZone)}. Service changes require contacting the business.</p>
    <button disabled={busy} onClick={() => void change()}>Cancel appointment</button>
    <ChangeTimes key={booking.changeVersion} date={date} setDate={setDate} slots={slots} busy={busy} move={change} owner={false} />
    <p role="status">{message}</p></section>;
}
export function OwnerAppointmentChanges({ businessId, booking }: { businessId: Id<'businesses'>; booking: AppointmentView }) {
  const cancel = useMutation(api.appointmentChanges.ownerCancel);
  const reschedule = useMutation(api.appointmentChanges.ownerReschedule);
  const now = useClock();
  const [date, setDate] = useState(() => localDate(booking.startsAt, booking.timeZone));
  const [showTimes, setShowTimes] = useState(false);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  const slots = useQuery(api.appointmentChanges.ownerAvailability, showTimes && booking.status === 'confirmed' && date ? { businessId, appointmentId: booking.appointmentId, date, currentMinute: Math.floor(now / minute) * minute } : 'skip');
  async function change(startsAt?: number) {
    setBusy(true); setMessage('');
    try {
      const args = { businessId, appointmentId: booking.appointmentId, expectedVersion: booking.changeVersion };
      if (startsAt === undefined) await cancel(args);
      else { await reschedule({ ...args, startsAt }); setMessage('Appointment rescheduled.'); }
    } catch (error) { setMessage(failure(error)); } finally { setBusy(false); }
  }
  if (booking.status !== 'confirmed') return null;
  return <section aria-label="Owner appointment changes"><p>Owners can handle changes after the visitor cutoff. Destination calendar rules still apply.</p>
    <div className="actions"><button disabled={busy} onClick={() => void change()}>Cancel appointment as owner</button><button className="secondary" disabled={busy} onClick={() => setShowTimes(value => !value)}>{showTimes ? 'Hide reschedule times' : 'Choose owner reschedule time'}</button></div>
    {showTimes && <ChangeTimes key={booking.changeVersion} date={date} setDate={setDate} slots={slots} busy={busy} move={change} owner />}
    <p role="status">{message}</p></section>;
}
function ChangeTimes({ date, setDate, slots, busy, move, owner }: { date: string; setDate: (date: string) => void; slots: Slots; busy: boolean; move: (startsAt: number) => Promise<void>; owner: boolean }) {
  const [selected, setSelected] = useState<number | null>(null);
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (selected !== null) { void move(selected); setSelected(null); } }
  const label = (instant: number) => {
    const timeZone = slots!.timeZone;
    const offset = (time: number) => new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(time).find(part => part.type === 'timeZoneName')!.value;
    const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instant);
    const zone = offset(instant);
    return offset(instant - day) !== zone || offset(instant + day) !== zone ? `${time} ${zone}` : time;
  };
  return <form onSubmit={submit}><p>Your booked service details, duration, buffer and price stay unchanged.</p>
    <label>New appointment date<input type="date" value={date} required onChange={event => { setDate(event.target.value); setSelected(null); }} /></label>
    {slots && <p>All destination dates and times use {slots.timeZone}.</p>}
    <fieldset disabled={busy}><legend>Available reschedule starts</legend>{slots === undefined ? <p role="status">Checking destination availability…</p> : !slots?.starts.length ? <p>No available destination times. Choose another date or contact the business.</p> : <div className="actions">{slots.starts.map(start => <button type="button" key={start} className={selected === start ? '' : 'secondary'} aria-pressed={selected === start} onClick={() => setSelected(start)}>{label(start)}</button>)}</div>}</fieldset>
    <button disabled={busy || selected === null || !slots?.starts.includes(selected)}>{owner ? 'Reschedule appointment as owner' : 'Reschedule appointment'}</button>
  </form>;
}

export function AppointmentChangeHistory({ businessId, appointmentId, timeZone }: { businessId: Id<'businesses'>; appointmentId: Id<'appointments'>; timeZone: string }) {
  const [open, setOpen] = useState(false);
  return <section aria-label="Reschedule history"><button className="secondary" aria-expanded={open} onClick={() => setOpen(value => !value)}>Reschedule history</button>{open && <RecordedMoves businessId={businessId} appointmentId={appointmentId} timeZone={timeZone} />}</section>;
}
function RecordedMoves({ businessId, appointmentId, timeZone }: { businessId: Id<'businesses'>; appointmentId: Id<'appointments'>; timeZone: string }) {
  const history = usePaginatedQuery(api.appointmentChanges.history, { businessId, appointmentId }, { initialNumItems: 20 });
  return <><p>Earlier unrecorded reschedules are unavailable. Saved confirmation, cancellation and money records remain separate.</p>
    {history.results.map(row => <p key={row.id}>Rescheduled by {row.actor} at {appointmentTime(row.changedAt, timeZone)}: {appointmentTime(row.fromStartsAt, timeZone)} → {appointmentTime(row.startsAt, timeZone)}</p>)}
    {history.status === 'LoadingFirstPage' ? <p>Loading reschedules…</p> : !history.results.length && <p>No recorded reschedules.</p>}
    {history.status === 'CanLoadMore' && <button onClick={() => history.loadMore(20)}>Older reschedules</button>}</>;
}
