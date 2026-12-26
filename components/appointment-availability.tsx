'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { appointmentTime } from './appointment-details';

const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const minutes = (value: FormDataEntryValue | null) => { const [h, m] = String(value).split(':').map(Number); return h * 60 + m; };
export function AppointmentAvailability({ businessId }: { businessId: Id<'businesses'> }) {
  const settings = useQuery(api.appointmentAvailability.ownerList, { businessId });
  const addBreak = useMutation(api.appointmentAvailability.addBreak);
  const addTimeOff = useMutation(api.appointmentAvailability.addTimeOff);
  const remove = useMutation(api.appointmentAvailability.remove);
  const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  async function save(operation: () => Promise<unknown>, success: string) {
    setBusy(true); setMessage('');
    try { await operation(); setMessage(success); }
    catch (error) { setMessage(error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to save. Check your connection and owner access.'); }
    finally { setBusy(false); }
  }
  function weekly(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    void save(() => addBreak({ businessId, weekday: Number(form.get('weekday')), open: minutes(form.get('open')), close: minutes(form.get('close')) }), 'Weekly break added.');
  }
  function timeOff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    void save(() => addTimeOff({ businessId, localStartsAt: String(form.get('start')), localEndsAt: String(form.get('end')), note: String(form.get('note')) }), 'Time off added.');
  }
  return <section className="card" aria-label="Breaks and time off"><h4>Breaks and time off</h4>
    <p>Close the whole business for new appointments. Existing appointments keep their booked times and buffers. Review commitments before adding a block.</p>
    {settings ? <><p>Enter local times in {settings.timeZone}. Weekly breaks retain their saved time zone. Time off retains its exact instants. For repeated daylight-saving times, endpoints use the first occurrence; nonexistent times are rejected.</p>
      <form onSubmit={weekly}><fieldset disabled={busy}><legend>Weekly break</legend><div className="grid">
        <label>Break day<select name="weekday" defaultValue="1">{days.map((name, i) => <option key={name} value={i}>{name}</option>)}</select></label>
        <label>Break starts<input name="open" type="time" defaultValue="13:00" required /></label>
        <label>Break ends<input name="close" type="time" defaultValue="14:00" required /></label>
      </div><button>Add weekly break</button></fieldset></form>
      <form onSubmit={timeOff}><fieldset disabled={busy}><legend>Time off</legend><div className="grid">
        <label>Time off starts<input name="start" type="datetime-local" required /></label>
        <label>Time off ends<input name="end" type="datetime-local" required /></label>
      </div><label>Time off note<input name="note" maxLength={500} /></label><p>The note is private to the owner.</p><button>Add time off</button></fieldset></form>
      {!settings.blocks.length && <p>No breaks or time off.</p>}
      {settings.blocks.map(block => <article key={block._id} className="card">{block.kind === 'weekly'
        ? <p>{days[block.weekday]} · {clock(block.open)}–{clock(block.close)} · {block.timeZone}</p>
        : <><p>{appointmentTime(block.startsAt, block.timeZone)} – {appointmentTime(block.endsAt, block.timeZone)}</p>{block.note && <p>{block.note}</p>}</>}
        <button className="secondary" disabled={busy} onClick={() => void save(() => remove({ businessId, blockId: block._id }), 'Availability block removed.')}>Remove {block.kind === 'weekly' ? 'weekly break' : 'time off'}</button>
      </article>)}
    </> : <p>Loading availability…</p>}<p role="status">{message}</p>
  </section>;
}
