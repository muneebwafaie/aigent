'use client';

import { Component, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, usePaginatedQuery, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { appointmentTime } from './appointment-details';

type Reference = { businessId: Id<'businesses'>; appointmentId: Id<'appointments'> };
type Review = FunctionReturnType<typeof api.appointmentConflicts.inspect>;
export function AppointmentConflictReview(props: Reference) {
  return <ReviewError><Review {...props} /></ReviewError>;
}
function Review(props: Reference) {
  const [currentMinute, setCurrentMinute] = useState(() => Math.floor(Date.now() / 60_000) * 60_000);
  useEffect(() => {
    const timer = setInterval(() => setCurrentMinute(Math.floor(Date.now() / 60_000) * 60_000), 30_000);
    return () => clearInterval(timer);
  }, []);
  const review = useQuery(api.appointmentConflicts.inspect, { ...props, currentMinute });
  const [showHistory, setShowHistory] = useState(false);
  if (!review) return <p role="status">Checking configuration differences…</p>;
  return <section aria-label="Configuration review"><h5>Configuration review</h5>
    {!review.active ? <p>No active protected commitment to review. Booked details and review history are retained.</p> : !review.issues.length ? <p>No current configuration differences.</p> : <>
      <p className="status">{review.resourceConflict ? review.acknowledged ? 'Resource conflict remains · owner acknowledged' : 'Resource conflict · review required' : review.acknowledged ? 'Booked terms retained · review acknowledged' : 'Review required'}</p>
      <ul>{review.issues.map(issue => <li key={issue.kind}>{issue.severity === 'resource' && <strong>Resource conflict: </strong>}{issue.message}</li>)}</ul>
      <p>Keep the agreed service, price and full protected time. To change the appointment, reschedule or cancel it explicitly. Changing settings or acknowledging this review never moves, extends, cancels or releases a booking.</p>
      {review.resourceConflict && <p>To clear the resource conflict, restore suitable hours, capacity or the booked staff member's availability and eligibility, review overlapping breaks/time off, or deliberately reschedule or cancel the affected appointment. Acknowledgement records your plan while the conflict stays visible.</p>}
      {!review.acknowledged && <Acknowledge key={review.reviewKey} reference={props} review={review} />}
    </>}
    <details><summary>Booked admission policy</summary>{review.bookingPolicy ? <>
      <p>{`Booked model: ${review.bookingPolicy.model}${review.bookingPolicy.model === 'capacity' ? ` · Booked capacity: ${review.bookingPolicy.capacity}` : ''} · Booked time zone: ${review.bookingPolicy.timeZone}`}</p>
      <ul>{review.bookingPolicy.hours.map((hours, i) => <li key={i}>{['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]}: {hours.closed ? 'Closed' : `${clock(hours.open)}–${clock(hours.close)}`}</li>)}</ul>
      {review.bookingPolicy.staffHours && <section aria-label="Booked staff working hours"><h6>Booked staff working hours</h6><ul>{review.bookingPolicy.staffHours.map((hours, i) => <li key={i}>{['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]}: {hours.closed ? 'Closed' : `${clock(hours.open)}–${clock(hours.close)}`}</li>)}</ul></section>}
      <p>Start spacing: {review.bookingPolicy.startSpacingMinutes} minutes · Notice: {review.bookingPolicy.minimumNoticeMinutes} minutes · Horizon: {review.bookingPolicy.horizonDays} days</p>
    </> : <p>Historical admission policy was not recorded for this booking. Its saved service and full protected interval remain reserved.</p>}</details>
    <button className="secondary" aria-expanded={showHistory} onClick={() => setShowHistory(value => !value)}>Review history</button>
    {showHistory && <History {...props} />}
  </section>;
}
function clock(minutes: number) { return `${Math.floor(minutes / 60).toString().padStart(2, '0')}:${(minutes % 60).toString().padStart(2, '0')}`; }
function Acknowledge({ reference, review }: { reference: Reference; review: Review }) {
  const acknowledge = useMutation(api.appointmentConflicts.acknowledge);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); setMessage('');
    try { await acknowledge({ ...reference, reviewKey: review.reviewKey, note: String(form.get('note')), keepCommitment: form.has('keep') }); }
    catch (error) { setMessage(error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to acknowledge. Check your connection and owner access, then try again.'); }
    finally { setBusy(false); }
  }
  return <form onSubmit={save}><label>Review note<textarea name="note" required maxLength={1000} /></label>
    <label className="capability-choice"><input name="keep" type="checkbox" required />Keep this appointment and its full protected time</label>
    <button disabled={busy}>Keep booked terms and acknowledge</button><p role="status">{message}</p>
  </form>;
}
function History(props: Reference) {
  const history = usePaginatedQuery(api.appointmentConflicts.history, props, { initialNumItems: 5 });
  return <div aria-label="Acknowledgement history">
    {history.status === 'LoadingFirstPage' ? <p>Loading review history…</p> : !history.results.length && <p>No acknowledgements recorded.</p>}
    {history.results.map(row => <article key={row.id}><p><strong>Acknowledged by owner</strong> · {appointmentTime(row.acknowledgedAt, 'UTC')}</p><p>{row.note}</p>
      <ul>{row.issues.map(issue => <li key={issue.kind}>{issue.message}</li>)}</ul>
      <p>Retained start: {appointmentTime(row.retainedInterval.startsAt, row.retainedInterval.timeZone)} · Protected until {appointmentTime(row.retainedInterval.protectedEndsAt, row.retainedInterval.timeZone)}</p>
      {row.retainedInterval.staffName && <p>Retained staff: {row.retainedInterval.staffName}</p>}
      {!!row.resourceBlocks.length && <><p>Reviewed unavailable intervals</p><ul>{row.resourceBlocks.map((block, i) => <li key={i}>{appointmentTime(block.start, row.currentPolicy.timeZone)} to {appointmentTime(block.end, row.currentPolicy.timeZone)}</li>)}</ul></>}
      <details><summary>Reviewed settings</summary><p>{`Model: ${row.currentPolicy.model}${row.currentPolicy.model === 'capacity' ? ` · Capacity: ${row.currentPolicy.capacity}` : ''} · Time zone: ${row.currentPolicy.timeZone}`}</p>
        <ul>{row.currentPolicy.hours.map((hours, i) => <li key={i}>{['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]}: {hours.closed ? 'Closed' : `${clock(hours.open)}–${clock(hours.close)}`}</li>)}</ul>
        {row.currentPolicy.staffHours && <><p>Reviewed staff hours</p><ul>{row.currentPolicy.staffHours.map((hours, i) => <li key={i}>{['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]}: {hours.closed ? 'Closed' : `${clock(hours.open)}–${clock(hours.close)}`}</li>)}</ul></>}
      </details><p>Full booked commitment retained.</p></article>)}
    {history.status === 'CanLoadMore' && <button onClick={() => history.loadMore(5)}>Older acknowledgements</button>}
  </div>;
}
class ReviewError extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <p role="alert">Configuration review is unavailable. Reload or contact support. Existing booked time remains protected.</p> : this.props.children; }
}
