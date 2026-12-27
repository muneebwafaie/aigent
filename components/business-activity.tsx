'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { OwnerWorkspace } from './workspace';

export function OwnerBusinessActivity({ businessId }: { businessId: string }) {
  return <OwnerWorkspace businessId={businessId} destination={`/dashboard/${businessId}/activity`}><BusinessActivity businessId={businessId as Id<'businesses'>} /></OwnerWorkspace>;
}
function BusinessActivity({ businessId }: { businessId: Id<'businesses'> }) {
  const [currentMinute, setMinute] = useState(() => Math.floor(Date.now() / 60000) * 60000);
  useEffect(() => { const timer = setInterval(() => setMinute(Math.floor(Date.now() / 60000) * 60000), 30000); return () => clearInterval(timer); }, []);
  const snapshot = useQuery(api.businessActivity.snapshot, { businessId, currentMinute });
  const [kind, setKind] = useState('all'), [source, setSource] = useState('all'), [from, setFrom] = useState(''), [through, setThrough] = useState('');
  const [attentionCount, setAttentionCount] = useState(20), [activityCount, setActivityCount] = useState(20);
  if (!snapshot) return <p role="status">Loading attention and activity…</p>;
  const kinds = [snapshot.relevant.commerce && ['order', 'Orders'], snapshot.relevant.appointments && ['appointment', 'Appointments'], snapshot.relevant.forms && ['inquiry', 'Inquiries'], snapshot.relevant.commerce && ['stock', 'Online stock']].filter(Boolean) as string[][];
  const events = snapshot.events.filter(event => (kind === 'all' || kind === event.kind) && (source === 'all' || source === event.source) && (!from || event.at >= Date.parse(`${from}T00:00:00Z`)) && (!through || event.at < Date.parse(`${through}T00:00:00Z`) + 86400000));
  function reset() { setActivityCount(20); }
  return <><Link href={`/dashboard/${businessId}`}>Back to business</Link><h1>Attention and activity</h1>
    <p>Recorded platform work only. Shop sales and unrecorded services are unavailable.</p>
    <p>Snapshot of the newest 50 records per source. Conflict review covers up to 20 active appointments from the next 50 scheduled records, including the previous day’s buffers. Stock review covers up to 50 variants. Earlier unrecorded appointment reschedules are unavailable.</p>
    {!snapshot.complete && <p role="status">Incomplete view: older work and events may be absent. Use the source panels and their Load more controls to review older records.</p>}
    <nav className="actions" aria-label="Operational records">{snapshot.relevant.commerce && <><Link href={`/dashboard/${businessId}#order-management`}>All order requests</Link><Link href={`/dashboard/${businessId}/products`}>Products and stock</Link></>}{snapshot.relevant.appointments && <Link href={`/dashboard/${businessId}#appointment-records`}>All appointment records</Link>}{snapshot.relevant.forms && <Link href={`/dashboard/${businessId}/forms`}>All inquiry responses</Link>}</nav>
    <section className="card business-activity" aria-label="Needs attention"><h2>Needs attention</h2><p>Current unresolved work. Activity filters below do not hide attention.</p>
      {!snapshot.attention.length && <p>No attention items in this snapshot.</p>}
      {snapshot.attention.slice(0, attentionCount).map(item => <article className="card" key={item.id} aria-label={`Attention ${item.id}`}><h3>{item.title}</h3><ul>{item.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul><Link href={item.href}>Open record</Link></article>)}
      {snapshot.attention.length > attentionCount && <button onClick={() => setAttentionCount(value => value + 20)}>Show more attention items</button>}
    </section>
    <section className="card business-activity" aria-label="Business activity"><h2>Business activity</h2><p>Newest recorded event first. Dates are inclusive UTC days; source stays the original transaction source. Standalone stock adjustments use owner.</p>
      <div className="editor-fields"><label htmlFor="activity-kind">Activity type</label><select id="activity-kind" value={kind} onChange={e => { setKind(e.target.value); reset(); }}><option value="all">All relevant types</option>{kinds.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      <label htmlFor="activity-source">Activity source</label><select id="activity-source" value={source} onChange={e => { setSource(e.target.value); reset(); }}><option value="all">All sources</option><option value="website">Website</option><option value="phone">Phone</option><option value="walk-in">Walk-in</option><option value="owner">Owner stock adjustment</option></select>
      <label htmlFor="activity-from">From date (UTC)</label><input id="activity-from" type="date" value={from} onChange={e => { setFrom(e.target.value); reset(); }} />
      <label htmlFor="activity-through">Through date (UTC)</label><input id="activity-through" type="date" value={through} onChange={e => { setThrough(e.target.value); reset(); }} /></div>
      {from && through && from > through && <p role="alert">Choose a through date on or after the from date.</p>}
      {!events.length && <p>No recorded events match in this snapshot.</p>}
      {events.slice(0, activityCount).map(event => <article className="card" key={event.id} aria-label={`Activity ${event.id}`}><h3>{event.event}</h3><p>{event.title}</p><p><time dateTime={new Date(event.at).toISOString()}>{new Date(event.at).toLocaleString('en-IN')}</time> · {event.source}</p><Link href={event.href}>Open record</Link></article>)}
      {events.length > activityCount && <button onClick={() => setActivityCount(value => value + 20)}>Show more activity</button>}
    </section></>;
}
