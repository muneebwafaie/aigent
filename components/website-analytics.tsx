'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { OwnerWorkspace } from './workspace';

const dayMs = 86_400_000;
export function OwnerAnalytics({ businessId }: { businessId: string }) {
  return <OwnerWorkspace businessId={businessId} destination={`/dashboard/${businessId}/analytics`}><Analytics businessId={businessId as Id<'businesses'>} /></OwnerWorkspace>;
}
function Analytics({ businessId }: { businessId: Id<'businesses'> }) {
  const [days, setDays] = useState<1 | 7 | 30>(30);
  const [throughDay, setThroughDay] = useState(() => Math.floor(Date.now() / dayMs));
  useEffect(() => { const timer = setInterval(() => setThroughDay(Math.floor(Date.now() / dayMs)), 60_000); return () => clearInterval(timer); }, []);
  const args = { businessId, days, throughDay };
  const traffic = useQuery(api.analytics.traffic, args);
  return <>
    <Link href={`/dashboard/${businessId}`}>Business workspace</Link><h1>Website analytics</h1>
    <p>Website activity saved by this platform. Saved requests, acceptance and payment are separate. Unrecorded shop activity is unavailable.</p>
    <label htmlFor="analytics-period">Reporting period (UTC)</label><select id="analytics-period" value={days} onChange={event => setDays(Number(event.target.value) as 1 | 7 | 30)}><option value={1}>Today</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select>
    <p>Includes the current partial UTC day. Conversions use the record creation date, not the appointment service date.</p>
    <section className="grid" aria-label="Website metrics">
      <article className="card"><h2>Storefront visits</h2><p className="analytics-number" aria-label="Storefront visits">{traffic?.visits ?? 'Loading…'}</p><p>One published-root visit per tab per UTC day. Same-tab reloads count once. Not unique people.</p>{traffic?.capped && <p className="notice">Traffic capped: at least one day reached the 1,000-visit pilot allowance.</p>}</article>
      <Conversion args={args} workflow="orders" title="Saved order requests" definition="Saved website requests, including later accepted or rejected requests. Saving is neither acceptance nor payment; WhatsApp navigation adds nothing." />
      <Conversion args={args} workflow="appointments" title="Website bookings" definition="Saved website appointments, including later cancellations. Phone and walk-in appointments are excluded. Confirmation does not mean payment collected." />
      <Conversion args={args} workflow="inquiries" title="Saved inquiries" definition="Saved website form submissions. An inquiry creates neither an order nor an appointment." />
    </section>
    <p>Conversions count distinct saved records even if content repeats. Exact order retries reuse one record. Separate successful inquiry or booking writes remain separate records. Failed operations, previews, private-page reads and reloads add no conversion signal.</p>
    <p>Traffic is unverified and may include bots. JavaScript or storage blocking can omit visits. Anonymous traffic can exhaust the daily allowance; this is a storage bound, not bot detection. Traffic is kept for up to 35 days. Conversion records follow their existing retention rules.</p>
    <p className="phone-only notice">Use a desktop to configure an optional analytics provider. Built-in reports are available here.</p><div className="desktop-only"><Integration businessId={businessId} /></div>
    {traffic && <section className="card" aria-label="Daily storefront traffic"><h2>Daily storefront traffic</h2><div className="analytics-days">{traffic.daily.map(row => <div key={row.day}><span>{new Date(row.day * dayMs).toISOString().slice(0, 10)}</span><meter aria-label={`Visits on ${new Date(row.day * dayMs).toISOString().slice(0, 10)}`} min={0} max={Math.max(1, ...traffic.daily.map(day => day.visits))} value={row.visits} /><span>{row.visits}{row.capped ? ' (capped)' : ''}</span></div>)}</div></section>}
  </>;
}
// The overview uses the same reporting queries and completeness contract as the full report.
export function WebsiteMetrics({ businessId, compact = false }: { businessId: Id<'businesses'>; compact?: boolean }) {
  const [throughDay, setThroughDay] = useState(() => Math.floor(Date.now() / dayMs));
  useEffect(() => { const timer = setInterval(() => setThroughDay(Math.floor(Date.now() / dayMs)), 60_000); return () => clearInterval(timer); }, []);
  const args = { businessId, days: 7 as const, throughDay };
  const traffic = useQuery(api.analytics.traffic, args);
  return <div className={compact ? 'grid compact-metrics' : 'grid'}>
    <article className="card"><h3>Storefront visits</h3><p className="analytics-number" aria-label="Storefront visits">{traffic?.visits ?? 'Loading…'}</p>{traffic?.capped && <p className="notice">Traffic capped: at least one day reached the 1,000-visit pilot allowance.</p>}</article>
    <Conversion args={args} workflow="orders" title="Saved order requests" definition="" />
    <Conversion args={args} workflow="appointments" title="Website bookings" definition="" />
    <Conversion args={args} workflow="inquiries" title="Saved inquiries" definition="" />
  </div>;
}

function Conversion({ args, workflow, title, definition }: { args: { businessId: Id<'businesses'>; days: 1 | 7 | 30; throughDay: number }; workflow: 'orders' | 'appointments' | 'inquiries'; title: string; definition: string }) {
  const result = useQuery(api.analytics.conversions, { ...args, workflow });
  if (!result) return <p role="status">Loading {title.toLowerCase()}…</p>;
  if (!result.visible) return null;
  return <article className="card"><h2>{title}</h2><p className="analytics-number" aria-label={title}>{result.count ?? 'Unavailable'}</p>{definition && <p>{definition}</p>}{result.count === null && <p className="notice">This period exceeds the 1,000-row or 2 MB reporting budget. Choose a shorter period; no partial total is shown.</p>}</article>;
}

function Integration({ businessId }: { businessId: Id<'businesses'> }) {
  const settings = useQuery(api.analytics.configuration, { businessId });
  if (!settings) return <p role="status">Loading optional integration…</p>;
  return <IntegrationForm businessId={businessId} settings={settings} />;
}
function IntegrationForm({ businessId, settings }: { businessId: Id<'businesses'>; settings: FunctionReturnType<typeof api.analytics.configuration> }) {
  const [enabled, setEnabled] = useState(settings.enabled), [region, setRegion] = useState(settings.region);
  const [projectToken, setProjectToken] = useState(settings.projectToken), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const save = useMutation(api.analytics.saveConfiguration);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setMessage('');
    try { await save({ businessId, enabled, region, projectToken }); if (!enabled) setProjectToken(''); setMessage('Analytics integration saved.'); }
    catch (error) { setMessage(error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to save. Check your connection and owner access.'); }
    finally { setBusy(false); }
  }
  return <section className="card" aria-label="Optional analytics integration"><h2>Optional PostHog visits</h2>
    <p>Built-in metrics work without a provider. To opt in, use your own existing PostHog Cloud project. No account or destination is created for you. Only new anonymous storefront visits are sent as the custom event <code>storefront_visit</code>; conversion records stay in the built-in report.</p>
    <p>No autocapture, replay, form contents, contact details, URLs or private-link data are sent. The provider receives network metadata inherent in a browser request. Delivery is best effort, with no retries or backfill; failure cannot invalidate a transaction. Arrange any required visitor notices for your provider.</p>
    <form onSubmit={submit}><fieldset className="editor-fields" disabled={busy}><legend>Existing provider configuration</legend>
      <label className="capability-choice"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />Enable PostHog visits</label>
      <label htmlFor="posthog-region">PostHog region</label><select id="posthog-region" value={region} onChange={event => setRegion(event.target.value as 'us' | 'eu')}><option value="us">US Cloud</option><option value="eu">EU Cloud</option></select>
      <label htmlFor="posthog-project">Public project token</label><input id="posthog-project" value={projectToken} onChange={event => setProjectToken(event.target.value)} autoComplete="off" spellCheck={false} maxLength={204} disabled={!enabled} required={enabled} aria-describedby="posthog-help" />
      <p id="posthog-help">The phc_ public project token is browser-visible when enabled. Never enter a secret or personal API key. Disabling removes the token from saved configuration.</p>
      <button disabled={busy}>{busy ? 'Saving…' : 'Save analytics integration'}</button>
    </fieldset><p role="status">{message || (settings.enabled ? 'PostHog visits enabled.' : 'External analytics is off.')}</p></form>
  </section>;
}
