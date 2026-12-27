'use client';
import { useEffect, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { OwnerWorkspace } from './workspace';
import { WebsiteMetrics } from './website-analytics';

export function OwnerBusinessActivity({ businessId }: { businessId: string }) {
  return <OwnerWorkspace businessId={businessId} destination={`/dashboard/${businessId}/activity`}><BusinessActivity businessId={businessId as Id<'businesses'>} /></OwnerWorkspace>;
}
// Avoid running the bounded operational scan behind the desktop setup screen.
function subscribeToPhone(onChange: () => void) {
  const media = window.matchMedia('(max-width:700px)');
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}
export function PhoneOverview({ businessId }: { businessId: Id<'businesses'> }) {
  const phone = useSyncExternalStore(subscribeToPhone, () => window.matchMedia('(max-width:700px)').matches, () => false);
  return phone ? <BusinessActivity businessId={businessId} compact /> : null;
}

export function BusinessActivity({ businessId, compact = false }: { businessId: Id<'businesses'>; compact?: boolean }) {
  const [currentMinute, setMinute] = useState(() => Math.floor(Date.now() / 60000) * 60000);
  useEffect(() => { const timer = setInterval(() => setMinute(Math.floor(Date.now() / 60000) * 60000), 30000); return () => clearInterval(timer); }, []);
  const snapshot = useQuery(api.businessActivity.snapshot, { businessId, currentMinute });
  const [kind, setKind] = useState('all'), [source, setSource] = useState('all'), [from, setFrom] = useState(''), [through, setThrough] = useState('');
  const [attentionCount, setAttentionCount] = useState(compact ? 3 : 20), [activityCount, setActivityCount] = useState(20);
  if (!snapshot) return <p role="status">Loading attention and activity…</p>;
  const kinds = [snapshot.relevant.commerce && ['order', 'Orders'], snapshot.relevant.appointments && ['appointment', 'Appointments'], snapshot.relevant.forms && ['inquiry', 'Inquiries'], snapshot.relevant.commerce && ['stock', 'Online stock']].filter(Boolean) as string[][];
  const events = snapshot.events.filter(event => (kind === 'all' || kind === event.kind) && (source === 'all' || source === event.source) && (!from || event.at >= Date.parse(`${from}T00:00:00Z`)) && (!through || event.at < Date.parse(`${through}T00:00:00Z`) + 86400000));
  function reset() { setActivityCount(20); }
  return <section className="business-overview" aria-label="Business overview">{compact ? <h2>Overview</h2> : <><Link href={`/dashboard/${businessId}`}>Back to business</Link><h1>Attention and activity</h1></>}
    <p><strong>{snapshot.attention.length} attention items in this bounded snapshot.</strong></p>
    <p className="phone-only notice">Use a desktop for website editing, bulk catalog work and advanced configuration.</p>
    <p>Recorded platform work only. Shop sales and unrecorded services are unavailable.</p>
    <details><summary>Snapshot coverage and limits</summary><p>Snapshot of the newest 50 records per source. Conflict review covers up to 20 active appointments from the next 50 scheduled records, including the previous day’s buffers. Stock review covers up to 50 variants. Earlier unrecorded appointment reschedules are unavailable.</p></details>
    {!snapshot.complete && <p role="status">Incomplete view: older work and events may be absent. Use the source panels and their Load more controls to review older records.</p>}
    <nav className="actions overview-navigation" aria-label="Operational records">{compact && <Link href={`/dashboard/${businessId}/activity`}>Attention and activity</Link>}<Link href={`/dashboard/${businessId}/preview`}>Website preview</Link><Link href={`/dashboard/${businessId}/analytics`}>Website analytics</Link>{(snapshot.relevant.commerce || snapshot.relevant.appointments) && <Link href={`/dashboard/${businessId}/finances`}>Recorded finances</Link>}{snapshot.relevant.commerce && <><Link href={`/dashboard/${businessId}#order-management`}>All order requests</Link><Link href={`/dashboard/${businessId}/products`}>Products and stock</Link></>}{snapshot.relevant.appointments && <><Link href={`/dashboard/${businessId}#appointment-records`}>All appointment records</Link><Link href={`/dashboard/${businessId}/availability`}>Limited availability</Link></>}{snapshot.relevant.forms && <Link href={`/dashboard/${businessId}/forms`}>All inquiry responses</Link>}</nav>
    <section className="overview-metrics" aria-label="Last 7 days website activity"><h2>Website · last 7 UTC days</h2><p>Includes today’s partial day. Saved requests and bookings are not collected payments. Visits are tab visits, not unique people.</p><WebsiteMetrics businessId={businessId} compact /></section>
    <section className="card business-activity" aria-label="Needs attention"><h2>Needs attention</h2><p>Current unresolved work.{!compact && " Activity filters below do not hide attention."}</p>
      {!snapshot.attention.length && <p>No attention items in this snapshot.</p>}
      {snapshot.attention.slice(0, attentionCount).map(item => <article className="card" key={item.id} aria-label={`Attention ${item.id}`}><h3>{item.title}</h3><ul>{item.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul><Link href={item.href}>Open record</Link></article>)}
      {snapshot.attention.length > attentionCount && <button onClick={() => setAttentionCount(value => value + 20)}>Show more attention items</button>}
    </section>
    {!compact && <section className="card business-activity" aria-label="Business activity"><h2>Business activity</h2><p>Newest recorded event first. Dates are inclusive UTC days; source stays the original transaction source. Standalone stock adjustments use owner.</p>
      <div className="editor-fields"><label htmlFor="activity-kind">Activity type</label><select id="activity-kind" value={kind} onChange={e => { setKind(e.target.value); reset(); }}><option value="all">All relevant types</option>{kinds.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      <label htmlFor="activity-source">Activity source</label><select id="activity-source" value={source} onChange={e => { setSource(e.target.value); reset(); }}><option value="all">All sources</option><option value="website">Website</option><option value="phone">Phone</option><option value="walk-in">Walk-in</option><option value="owner">Owner stock adjustment</option></select>
      <label htmlFor="activity-from">From date (UTC)</label><input id="activity-from" type="date" value={from} onChange={e => { setFrom(e.target.value); reset(); }} />
      <label htmlFor="activity-through">Through date (UTC)</label><input id="activity-through" type="date" value={through} onChange={e => { setThrough(e.target.value); reset(); }} /></div>
      {from && through && from > through && <p role="alert">Choose a through date on or after the from date.</p>}
      {!events.length && <p>No recorded events match in this snapshot.</p>}
      {events.slice(0, activityCount).map(event => <article className="card" key={event.id} aria-label={`Activity ${event.id}`}><h3>{event.event}</h3><p>{event.title}</p><p><time dateTime={new Date(event.at).toISOString()}>{new Date(event.at).toLocaleString('en-IN')}</time> · {event.source}</p><Link href={event.href}>Open record</Link></article>)}
      {events.length > activityCount && <button onClick={() => setActivityCount(value => value + 20)}>Show more activity</button>}
    </section>}</section>;
}
