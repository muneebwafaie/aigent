'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, usePaginatedQuery, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';

export function ManualAppointment({ businessId }: { businessId: Id<'businesses'> }) {
  const settings = useQuery(api.appointments.getSettings, { businessId });
  const services = usePaginatedQuery(api.appointments.ownerServices, { businessId }, { initialNumItems: 20 });
  const book = useMutation(api.appointmentManual.book);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); setMessage('');
    try {
      await book({ businessId, serviceId: String(form.get('serviceId')) as Id<'appointmentServices'>,
        source: String(form.get('source')) as 'phone' | 'walk-in', localStartsAt: String(form.get('start')),
        occurrence: String(form.get('occurrence')) as 'first' | 'second', visitorName: String(form.get('name')), phone: String(form.get('phone')) });
      setMessage('Manual appointment confirmed.');
    } catch (error) { setMessage(error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to confirm. Check your connection and owner access, then try again.'); }
    finally { setBusy(false); }
  }
  return <section className="card" aria-label="Manual appointment"><h4>Manual appointment</h4>
    <p>Enter a phone booking or walk-in for one published service. Working hours, breaks, time off, notice, horizon, start spacing and protected buffers apply to every booking.</p>
    <p>Enter the start in {settings?.timeZone ?? 'the business time zone'}. Customer details are optional for owner entry. Source records where the booking began.</p>
    <form onSubmit={submit}><fieldset disabled={busy || !settings}><legend>Booking details</legend>
      <label>Manual service<select name="serviceId" defaultValue="" required><option value="" disabled>Choose a published service</option>
        {services.results.filter(service => service.published).map(service => <option key={service._id} value={service._id}>{service.published!.name}</option>)}
      </select></label>
      <label>Appointment source<select name="source" defaultValue="phone"><option value="phone">Phone</option><option value="walk-in">Walk-in</option></select></label>
      <label>Manual appointment starts<input type="datetime-local" name="start" required /></label>
      <label>Repeated time occurrence<select name="occurrence" defaultValue="first"><option value="first">First occurrence</option><option value="second">Second occurrence</option></select></label>
      <p>For a repeated daylight-saving hour, choose its first or second occurrence. At other times both choices refer to the same instant.</p>
      <label>Visitor name (optional)<input name="name" maxLength={120} /></label>
      <label>Visitor phone (optional)<input name="phone" type="tel" maxLength={30} /></label>
      <button>Confirm manual appointment</button>
    </fieldset></form>{services.status === 'CanLoadMore' && <button className="secondary" onClick={() => services.loadMore(20)}>Load more manual services</button>}
    <p role="status">{message}</p>
  </section>;
}
