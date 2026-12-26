'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ConvexError } from 'convex/values';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { OwnerWorkspace } from './workspace';

function errorMessage(error: unknown) { return error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to import. Check your connection and owner access, then try again.'; }

export function OwnerCustomerImport({ businessId, importId }: { businessId: string; importId?: string }) {
  return <OwnerWorkspace businessId={businessId} destination={`/dashboard/${businessId}/customers/import`}><ImportCustomers key={importId ?? 'upload'} businessId={businessId as Id<'businesses'>} importId={importId as Id<'customerImports'> | undefined} /></OwnerWorkspace>;
}

function ImportCustomers({ businessId, importId }: { businessId: Id<'businesses'>; importId?: Id<'customerImports'> }) {
  const business = useQuery(api.workspaces.get, { businessId });
  const preview = useMutation(api.customerImports.preview);
  const router = useRouter();
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!business) return <p role="status">Loading your business…</p>;
  return <><Link href={`/dashboard/${businessId}/customers`}>All customers</Link>{importId ? <ImportReview businessId={businessId} importId={importId} /> : <>
    <h1>Import customers</h1>
    <p>Export your spreadsheet as UTF-8 CSV. Use headers external_id,name,phone,email,notes,customer_id. Only external_id and name are required. Download the example to get started.</p>
    <p><a download="customer-import.csv" href="/customer-import.csv">Download example CSV</a></p>
    <p>Keep external_id stable and unique across this business (for example register:001). Reuse it for the same person on later imports. Keep phone numbers as spreadsheet text.</p>
    <p>To identify an existing person explicitly, open their directory record and copy the final part of its address into customer_id. A shared phone never selects a person automatically.</p>
    <p>Up to 100 rows and 128 KiB per file. You will review every change before applying it.</p>
    <form onSubmit={async event => { event.preventDefault(); if (!file) return; setBusy(true); setError(''); try {
      if (file.size > 128 * 1024) throw new ConvexError('Use a CSV of at most 128 KiB.');
      const csv = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      const id = await preview({ businessId, csv });
      router.push(`/dashboard/${businessId}/customers/import?preview=${id}`);
    } catch (error) { setError(errorMessage(error)); setBusy(false); } }} className="card">
      <label htmlFor="customer-csv">Customer CSV file</label><input id="customer-csv" type="file" accept=".csv,text/csv" required onChange={event => setFile(event.target.files?.[0])} />
      {error && <p role="alert">{error}</p>}<div className="actions"><button disabled={busy || !file}>{busy ? 'Preparing preview…' : 'Preview import'}</button></div>
    </form></>}</>;
}

function ImportReview({ businessId, importId }: { businessId: Id<'businesses'>; importId: Id<'customerImports'> }) {
  const batch = useQuery(api.customerImports.get, { businessId, importId });
  const apply = useMutation(api.customerImports.apply);
  const preview = useMutation(api.customerImports.preview);
  const router = useRouter();
  const [choices, setChoices] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!batch) return <p role="status">Loading import…</p>;
  return <><h1>Review customer import</h1><p>Nothing changes until you choose each addition or update and apply. Skipped and invalid rows make no changes. Blank optional cells keep existing values; nonblank cells replace them, including notes. Use the customer editor to clear a field.</p>
    {batch.result ? <p role="status">Import applied: {batch.result.added} added, {batch.result.updated} updated, {batch.result.skipped} skipped.</p> : <>
      {batch.stale && <div className="notice"><p role="alert">Customer records changed. Refresh preview and review every decision again.</p><button className="secondary" disabled={busy} onClick={async () => { setBusy(true); setError(''); try {
        const id = await preview({ businessId, csv: batch.csv });
        router.replace(`/dashboard/${businessId}/customers/import?preview=${id}`);
      } catch (error) { setError(errorMessage(error)); setBusy(false); } }}>Refresh preview</button></div>}
      {batch.rows.map(row => <section className="card customer-import-row" key={row.row} aria-label={`Import row ${row.row}`}>
        <h2>Row {row.row}: {row.name || 'Missing name'}</h2><span className="status">{row.kind === 'addition' ? 'Addition' : row.kind === 'match' ? 'Proposed match' : row.kind === 'ambiguous' ? 'Ambiguous' : 'Invalid'}</span>
        <p>Reference: {row.externalId || 'Missing reference'}</p><dl><dt>Incoming phone</dt><dd>{row.phone || 'Blank'}</dd><dt>Incoming email</dt><dd>{row.email || 'Blank'}</dd><dt>Incoming notes</dt><dd className="customer-notes">{row.notes || 'Blank'}</dd></dl>
        {row.reason && <p>{row.reason}</p>}
        {row.candidateDetails.map(person => <div key={person._id} className="card"><h3>Current: <Link href={`/dashboard/${businessId}/customers/${person._id}`}>{person.name}</Link></h3><dl><dt>Customer ID</dt><dd>{person._id}</dd><dt>Phone</dt><dd>{person.phone || 'Not recorded'}</dd><dt>Email</dt><dd>{person.email || 'Not recorded'}</dd><dt>Notes</dt><dd className="customer-notes">{person.notes || 'No notes'}</dd></dl></div>)}
        <label htmlFor={`decision-${row.row}`}>Decision for row {row.row}</label><select className="customer-import-decision" id={`decision-${row.row}`} disabled={busy || batch.stale || row.kind === 'invalid'} value={choices[row.row] ?? 'skip'} onChange={event => setChoices({ ...choices, [row.row]: event.target.value })}><option value="skip">Skip</option>{row.kind !== 'invalid' && !row.fixed && <option value="add">Add new customer</option>}{row.candidateDetails.map(person => <option key={person._id} value={`update:${person._id}`}>Update {person.name} ({person._id})</option>)}</select>
      </section>)}
      {error && <p role="alert">{error}</p>}
      <div className="actions"><button disabled={busy || batch.stale || !Object.values(choices).some(value => value !== 'skip')} onClick={async () => { setBusy(true); setError(''); try {
        await apply({ businessId, importId, decisions: batch.rows.map(row => {
          const choice = choices[row.row] ?? 'skip';
          return choice.startsWith('update:') ? { row: row.row, action: 'update' as const, customerId: choice.slice(7) as Id<'customers'> } : { row: row.row, action: choice === 'add' ? 'add' as const : 'skip' as const };
        }) });
      } catch (error) { setError(errorMessage(error)); } finally { setBusy(false); } }}>{busy ? 'Applying…' : 'Apply reviewed changes'}</button></div>
    </>}
    <Link href={`/dashboard/${businessId}/customers/import`}>Start another import</Link>
  </>;
}
