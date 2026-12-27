'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from 'convex/react';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { OwnerWorkspace } from './workspace';

type Filters = FunctionArgs<typeof api.recordedFinances.report>;
type Totals = NonNullable<FunctionReturnType<typeof api.recordedFinances.report>['totals']>;
const money = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
const date = (time: number) => new Date(time).toISOString().slice(0, 10);
const provisional = (value: number | null | undefined, count = false) => value === undefined ? 'Unavailable' : value === null ? 'Not attributed by method' : count ? String(value) : money(value);
export function OwnerRecordedFinances({ businessId }: { businessId: string }) {
  return <OwnerWorkspace businessId={businessId} destination={`/dashboard/${businessId}/finances`}><Finances businessId={businessId as Id<'businesses'>} /></OwnerWorkspace>;
}
function Finances({ businessId }: { businessId: Id<'businesses'> }) {
  const [fromDate, setFromDate] = useState(() => date(Date.now() - 29 * 86_400_000));
  const [throughDate, setThroughDate] = useState(() => date(Date.now()));
  const [source, setSource] = useState<Filters['source']>('all'), [method, setMethod] = useState<Filters['method']>('all');
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(fromDate) && /^\d{4}-\d{2}-\d{2}$/.test(throughDate) && fromDate <= throughDate;
  const result = useQuery(api.recordedFinances.report, valid ? { businessId, fromDate, throughDate, source, method } : 'skip');
  return <>
    <Link href={`/dashboard/${businessId}`}>Business workspace</Link><h1>Recorded finances</h1>
    <p>Recorded platform activity in INR. This report does not cover the whole business.</p>
    <p>Unrecorded in-store merchandise sales: unavailable.</p>
    <fieldset className="editor-fields"><legend>Report filters</legend>
      <label htmlFor="finance-from">From date (UTC)</label><input id="finance-from" type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} />
      <label htmlFor="finance-through">Through date (UTC)</label><input id="finance-through" type="date" value={throughDate} onChange={e => setThroughDate(e.target.value)} />
      <label htmlFor="finance-source">Transaction source</label><select id="finance-source" value={source} onChange={e => setSource(e.target.value as Filters['source'])}><option value="all">All recorded sources</option><option value="website">Website</option><option value="phone">Phone</option><option value="walk-in">Walk-in</option></select>
      <label htmlFor="finance-method">Payment method</label><select id="finance-method" value={method} onChange={e => setMethod(e.target.value as Filters['method'])}><option value="all">All recorded methods</option><option value="cash">Cash</option><option value="upi">UPI</option><option value="other">Other external method</option></select>
    </fieldset>
    {(source === 'phone' || source === 'walk-in') && <p>Selected source covers recorded appointments only. In-store merchandise sales are unavailable.</p>}
    <p>Dates include both UTC calendar days, including a partial current day. Source always means where the transaction originated: website pickup paid in cash remains website; phone and walk-in UPI stay phone and walk-in.</p>
    {!valid ? <p role="status">Choose a valid date range.</p> : !result ? <p role="status">Loading recorded finances…</p> : <>
      {!result.complete && <p className="notice" role="status">Unavailable: this selection exceeds the 1,000-record / 2 MB read budget or cannot be totaled safely. Choose a shorter period. No partial totals are shown.</p>}
      {!result.ordersVisible && !result.appointmentsVisible ? <p>No enabled order or appointment capability or recorded history.</p> : <>
        <section className="card" aria-label="Combined recorded finances"><h2>Combined recorded activity</h2><Amounts totals={result.totals} /></section>
        <div className="grid">
          {result.ordersVisible && (source === 'all' || source === 'website') && <section className="card" aria-label="Recorded order finances"><h2>Order value</h2><Amounts totals={result.orders} prefix="Order " />
            <dl className="finance-amounts"><dt>Orders with provisional delivery totals · created in period</dt><dd aria-label="Unresolved delivery requests">{provisional(result.orders?.unresolvedDeliveryCount, true)}</dd>
              <dt>Provisional delivery amount · excluded from known value and debt</dt><dd aria-label="Provisional order value">{provisional(result.orders?.provisionalValuePaise)}</dd></dl>
            <Link href={`/dashboard/${businessId}`}>Review saved orders</Link></section>}
          {result.appointmentsVisible && <section className="card" aria-label="Recorded appointment finances"><h2>Booked appointment value</h2><Amounts totals={result.appointments} prefix="Appointment " /><Link href={`/dashboard/${businessId}`}>Review saved appointments</Link></section>}
        </div>
      </>}
    </>}
    <section className="card"><h2>How to read these figures</h2>
      <p>Requested / booked value uses known saved totals for orders and appointments created in the date range, including requests later rejected and records later cancelled. It is not sales or revenue. Delivery without an agreed final fee appears separately as provisional, including historical cancelled requests; those amounts are neither known final charges nor outstanding collection. Current outstanding is for that same creation cohort, as it stands now: only accepted, uncancelled orders with resolved delivery and uncancelled appointments without a receipt. Fulfillment or attendance alone does not collect money. Refunds do not reopen outstanding.</p>
      <p>Gross collected and refunds use each permanent ledger entry’s actual recording date, original source and actual external method. Refund approval alone moves no money. Net movement is gross collected minus refunds in this recording period and can be negative. Receipts and refunds may concern records created outside this period: do not subtract collections from requested / booked value to infer outstanding.</p>
      <p>Payment-method filters apply only to recorded receipts and refunds. Requested / booked value and outstanding are not attributed by method; unpaid records have no collected method, and a refund can use a different method from its receipt.</p>
      <p>Only relevant enabled capabilities and retained historical records appear. Website merchandise requests and website, phone and walk-in appointments are covered where recorded. Unrecorded shop merchandise sales and other missing channels remain unavailable.</p>
    </section>
  </>;
}
function Amounts({ totals, prefix = '' }: { totals: Totals | null; prefix?: string }) {
  const display = (key: keyof Totals) => !totals ? 'Unavailable' : totals[key] === null ? 'Not attributed by method' : money(totals[key]);
  return <dl className="finance-amounts">
    <dt>Known requested / booked value · created in period</dt><dd aria-label={`${prefix}Recorded value`}>{display('valuePaise')}</dd>
    <dt>Current outstanding · records created in period</dt><dd aria-label={`${prefix}Outstanding`}>{display('outstandingPaise')}</dd>
    <dt>Gross collected · recorded in period</dt><dd aria-label={`${prefix}Gross collected`}>{display('collectedPaise')}</dd>
    <dt>Refunds · recorded in period</dt><dd aria-label={`${prefix}Refunds`}>{display('refundedPaise')}</dd>
    <dt>Net money movement · recorded in period</dt><dd aria-label={`${prefix}Net money movement`}>{display('netPaise')}</dd>
  </dl>;
}
