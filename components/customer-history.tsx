'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, usePaginatedQuery, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';

const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(value / 100);
type Record = FunctionReturnType<typeof api.customerHistory.list>['page'][number];
type Change = FunctionArgs<typeof api.customerHistory.change>;
export function CustomerHistory({ businessId, customerId }: { businessId: Id<'businesses'>; customerId: Id<'customers'> }) {
  const history = usePaginatedQuery(api.customerHistory.list, { businessId, customerId }, { initialNumItems: 20 });
  const spending = useQuery(api.customerHistory.spending, { businessId, customerId });
  return <section className="customer-history" aria-label="Recorded customer history"><h2>Recorded customer history</h2>
    <p>Only records explicitly selected by an owner appear here. Shared names, phone numbers and emails never combine people.</p>
    <p>Unrecorded shop sales and services are unavailable; this is not total business income.</p>
    <section className="card" aria-label="Recorded spending"><h3>Recorded spending</h3>{spending ? spending.available ? <>
      <p>{spending.complete ? 'Totals for all associated records.' : 'Totals for the newest 100 associated records only. Older history is available below; these are not lifetime totals.'}</p>
      <p>Collected: {money(spending.collectedPaise)}</p><p>Refunded: {money(spending.refundedPaise)}</p><p>Net spending: {money(spending.netPaise)}</p><p>Uncollected order/service value: {money(spending.uncollectedPaise)}</p>
      {spending.unresolvedDeliveryCount > 0 && <p>Orders with provisional delivery totals: {spending.unresolvedDeliveryCount}. These amounts are excluded from uncollected value until the delivery fee is agreed.</p>}
    </> : <p>Recorded spending is unavailable for this selection's size. Use the paginated source history below; no partial amounts are presented as totals.</p> : <p>Loading recorded spending…</p>}</section>
    {history.status === 'LoadingFirstPage' ? <p>Loading history…</p> : !history.results.length && <p>No associated records yet.</p>}
    <p>Newest original record first. Associating an old record does not change when it was created.</p>
    {history.results.map(record => <article key={record.recordId} className="card" aria-label={`History record ${record.recordId}`}><RecordDetails record={record} /><AssociationButton key={record.version} businessId={businessId} record={record} customerId={null} label="Unlink from this customer" /></article>)}
    {history.status === 'CanLoadMore' && <button onClick={() => history.loadMore(20)}>Load more history</button>}
    <Candidates businessId={businessId} customerId={customerId} />
  </section>;
}
function RecordDetails({ record }: { record: Omit<Record, 'version'> }) {
  return <><h4>{record.kind}: {record.title}</h4><p>{record.person}{record.phone && <> · {record.phone}</>}</p><p>Record ID: {record.recordId}</p><p>Created: <time dateTime={new Date(record.createdAt).toISOString()}>{new Date(record.createdAt).toLocaleString('en-IN')}</time></p>
    <p>Source: {record.source}</p><p>{record.status}</p><p>{record.detail}</p><p>{record.deliveryPending ? 'Provisional order amount; delivery unresolved' : 'Saved order/service value'}: {money(record.valuePaise)}</p><p>Uncollected value: {money(record.uncollectedPaise)}</p>
    <p>Collected: {money(record.collectedPaise)} · Refunded: {money(record.refundedPaise)} · Net spending: {money(record.netPaise)}</p>
    {record.receipt && <p>Receipt · {record.receipt.method} · {money(record.receipt.amountPaise)} · {new Date(record.receipt.recordedAt).toLocaleString('en-IN')}</p>}
    {record.refunds.map(refund => <p key={refund.id}>Refund · {refund.method} · {money(refund.amountPaise)} · {new Date(refund.recordedAt).toLocaleString('en-IN')}</p>)}
    {!record.refundsComplete && <p>Latest 20 refunds shown; totals include all refunds. Open the source record for earlier refunds.</p>}
    {record.returnQuantities.filter(line => line.returnedQuantity > 0).map(line => <p key={line.variantId}>Returned: {line.returnedQuantity} · Sellable: {line.sellableQuantity} · Restocked: {line.restockedQuantity} · Unsellable disposed: {line.unsellableDisposedQuantity}</p>)}
    <Link href={record.href}>Open source record</Link></>;
}
function Candidates({ businessId, customerId }: { businessId: Id<'businesses'>; customerId: Id<'customers'> }) {
  const [kind, setKind] = useState<'appointment' | 'order' | 'inquiry'>('appointment');
  const records = usePaginatedQuery(api.customerHistory.candidates, { businessId, customerId, kind }, { initialNumItems: 20 });
  return <section aria-label="Associate existing records"><h3>Associate existing records</h3><p>Select the actual record after checking its details. Unnamed walk-ins stay unlinked until you select them.</p>
    <label htmlFor="history-kind">Record type</label><select id="history-kind" value={kind} onChange={event => setKind(event.target.value as typeof kind)}><option value="appointment">Appointments</option><option value="order">Orders</option><option value="inquiry">Inquiries</option></select>
    {records.status === 'LoadingFirstPage' ? <p>Loading records…</p> : !records.results.length && <p>No recorded activity of this type.</p>}
    {records.results.map(record => <article className="card" key={record.recordId} aria-label={`Available record ${record.recordId}`}><RecordDetails record={record} /><p>Associated customer: {record.customerName ?? 'Unlinked'}</p>
      {record.customerId === customerId ? <p>Already associated with this customer.</p> : <AssociationButton key={`${record.version}-${customerId}`} businessId={businessId} customerId={customerId} record={record} label={record.customerId ? `Reassign from ${record.customerName} to this customer` : 'Associate with this customer'} />}
    </article>)}
    {records.status === 'CanLoadMore' && <button onClick={() => records.loadMore(20)}>Load more available records</button>}
  </section>;
}
function AssociationButton({ businessId, customerId, record, label }: { businessId: Id<'businesses'>; customerId: Id<'customers'> | null; record: Record; label: string }) {
  const change = useMutation(api.customerHistory.change);
  const [attempt, setAttempt] = useState<Change | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function submit() {
    const pending = attempt ?? { businessId, customerId, recordId: record.recordId, kind: record.kind, expectedVersion: record.version, requestKey: crypto.randomUUID() };
    setAttempt(pending); setBusy(true); setError('');
    try { await change(pending); setAttempt(null); }
    catch (error) { setError(error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to confirm the association. Retry the same selection after checking your connection.'); }
    finally { setBusy(false); }
  }
  return <><button className="secondary" disabled={busy} onClick={() => void submit()}>{attempt ? 'Retry same association change' : label}</button>{error && <p role="alert">{error}</p>}</>;
}
