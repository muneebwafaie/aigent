'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { importFields, readAssortmentCsv, type ColumnMapping, type ImportField } from '@/convex/lib/assortmentCsv';
import { OwnerWorkspace } from './workspace';

const labels: Record<ImportField, string> = { product_key: 'product key', variant_key: 'variant key', name: 'name', description: 'description', size: 'size', color: 'color', shared_price: 'shared price', price_override: 'price override', online_total: 'online total', intent: 'intent', product_id: 'product ID', variant_id: 'variant ID' };
function failure(error: unknown) { return error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to import. Check the UTF-8 CSV, your connection and owner access.'; }
const rupees = (value?: number) => value === undefined ? 'Not set' : `₹${(value / 100).toFixed(2)}`;

export function OwnerAssortmentImport({ businessId, importId }: { businessId: string; importId?: string }) {
  return <OwnerWorkspace businessId={businessId} destination={`/dashboard/${businessId}/products/import`}><p className="phone-only notice">Use a desktop for spreadsheet imports and bulk catalog work.</p><div className="phone-only"><Link href={`/dashboard/${businessId}/products`}>Individual stock updates</Link></div><div className="desktop-only"><ImportAssortment key={importId ?? 'upload'} businessId={businessId as Id<'businesses'>} importId={importId as Id<'assortmentImports'> | undefined} /></div></OwnerWorkspace>;
}

function ImportAssortment({ businessId, importId }: { businessId: Id<'businesses'>; importId?: Id<'assortmentImports'> }) {
  const business = useQuery(api.workspaces.get, { businessId });
  const preview = useMutation(api.assortmentImports.preview), prepare = useMutation(api.assortmentImports.prepareMatching);
  const router = useRouter();
  const [csv, setCsv] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [sample, setSample] = useState<string[]>([]);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  if (!business) return <p role="status">Loading your business…</p>;
  return <><Link href={`/dashboard/${businessId}/products`}>All products</Link>{importId ? <ImportReview businessId={businessId} importId={importId} /> : <>
    <h1>Import spreadsheet assortment</h1>
    <p>Export your spreadsheet as comma-separated UTF-8 CSV. XLSX is unsupported. Map your columns, preview, then explicitly review each change.</p>
    <p><a download href="/assortment-import.csv">Download example assortment</a> · <a download href="/assortment-corrections.csv">Download example corrections</a></p>
    <p>One row per size/color variant. Keep product keys stable within this business and variant keys stable within each product. Keep keys as spreadsheet text to retain leading zeroes. Up to 100 rows and 128 KiB per file; larger assortments can use several reviewed files.</p>
    <p>Blank optional content keeps existing values. Use “inherit” to remove a price override. Photos and omitted variants are retained. Products remain private drafts until separate product review and publication.</p>
    <p>Online total means the TOTAL set aside for website sales, including committed units. It is never an additive restock. Shop stock is outside this count.</p>
    <form className="card" onSubmit={async event => { event.preventDefault(); setBusy(true); setError(''); try {
      while (!(await prepare({ businessId })).done) { /* bounded legacy identity batches */ }
      const id = await preview({ businessId, csv, mapping });
      router.push(`/dashboard/${businessId}/products/import?preview=${id}`);
    } catch (error) { setError(failure(error)); setBusy(false); } }}>
      <label htmlFor="assortment-csv">Assortment CSV file</label><input id="assortment-csv" type="file" accept=".csv,text/csv" disabled={busy} onChange={async event => {
        setCsv(''); setHeaders([]); setError('');
        const file = event.target.files?.[0]; if (!file) return;
        setBusy(true);
        try {
          if (file.size > 128 * 1024) throw new ConvexError('Use a UTF-8 CSV of at most 128 KiB.');
          const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
          const parsed = readAssortmentCsv(text);
          const automatic: ColumnMapping = {};
          for (const field of importFields) { const index = parsed.headers.findIndex(h => h.toLowerCase() === field); if (index >= 0) automatic[field] = index; }
          setCsv(text); setHeaders(parsed.headers); setSample(parsed.records[0].cells); setMapping(automatic);
        } catch (error) { setError(failure(error)); } finally { setBusy(false); }
      }} />
      {!!headers.length && <fieldset disabled={busy}><legend>Map spreadsheet columns</legend>
        <p>Product key, variant key, name, size and color are required. Other columns can be ignored. Prices are INR, with up to two decimals.</p>
        <p>Optional intent: update requires a match; add requires a new variant; blank proposes either. If names or options are ambiguous, copy the intended product/variant IDs from the preview or product editor into the CSV, then preview again.</p>
        {importFields.map(field => <div key={field}><label htmlFor={`map-${field}`}>Map {labels[field]}</label><select id={`map-${field}`} value={mapping[field] ?? ''} onChange={event => { const next = { ...mapping }; if (event.target.value === '') delete next[field]; else next[field] = Number(event.target.value); setMapping(next); }}>
          <option value="">Ignore column</option>{headers.map((header, index) => <option key={index} value={index}>{header}</option>)}
        </select>{mapping[field] !== undefined && <p>First row: {sample[mapping[field]!] || 'Blank'}</p>}</div>)}
      </fieldset>}
      {error && <p role="alert">{error}</p>}
      <div className="actions"><button disabled={busy || !csv}>{busy ? 'Preparing…' : 'Preview import'}</button></div>
    </form></>}</>;
}

function ImportReview({ businessId, importId }: { businessId: Id<'businesses'>; importId: Id<'assortmentImports'> }) {
  const batch = useQuery(api.assortmentImports.get, { businessId, importId });
  const apply = useMutation(api.assortmentImports.apply), preview = useMutation(api.assortmentImports.preview);
  const router = useRouter();
  const [choices, setChoices] = useState<Record<number, boolean>>({}), [stocks, setStocks] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  if (!batch) return <p role="status">Loading import…</p>;
  const kinds = { addition: 'Addition', match: 'Matched update', unmatched: 'Unmatched', ambiguous: 'Ambiguous', invalid: 'Invalid' };
  return <><h1>Review assortment import</h1>
    <p>Apply content as private drafts. Published content and photos stay unchanged. Each row starts skipped; stock requires its own review. Unchecked totals leave stock unchanged.</p>
    <p>Accepted keys keep stable IDs on reimport. First-time name and size/color matches are proposals requiring your review. Ambiguous, unmatched and invalid rows must be corrected in the CSV and previewed again.</p>
    {batch.result ? <p role="status">Import applied: {batch.result.applied} rows applied, {batch.result.skipped} skipped.</p> : <>
      {batch.stale && <div className="notice"><p role="alert">Catalog or stock changed. Refresh preview and review every decision again.</p><button className="secondary" disabled={busy} onClick={async () => { setBusy(true); setError(''); try {
        const id = await preview({ businessId, csv: batch.csv, mapping: batch.mapping });
        router.replace(`/dashboard/${businessId}/products/import?preview=${id}`);
      } catch (error) { setError(failure(error)); setBusy(false); } }}>Refresh preview</button></div>}
      {batch.rows.map(row => <section className="card customer-import-row" key={row.row} aria-label={`Import row ${row.row}`}>
        <h2>Row {row.row}: {row.name || 'Missing name'}</h2><span className="status">{kinds[row.kind]}</span>
        <p>Product key: {row.product_key || 'Missing'} · Variant key: {row.variant_key || 'Missing'}</p><p>{row.reason}</p>
        <dl><dt>Incoming description</dt><dd className="customer-notes">{row.description || 'Keep existing'}</dd><dt>Incoming size/color</dt><dd>{row.size} · {row.color}</dd><dt>Incoming shared price (INR)</dt><dd>{row.shared_price || 'Keep existing'}</dd><dt>Incoming override (INR)</dt><dd>{row.price_override || 'Keep existing'}</dd></dl>
        {row.current && <div className="notice"><h3>Current draft</h3><p>{row.current.name}</p><p className="customer-notes">{row.current.description || 'No description'}</p><p>{row.current.size} · {row.current.color} · Shared {rupees(row.current.pricePaise)} · Override {rupees(row.current.priceOverridePaise)} · {row.current.photoCount} photos retained</p></div>}
        {row.productId && <p>Product ID: {row.productId}</p>}{row.variantId && <p>Variant ID: {row.variantId}</p>}
        {row.candidates.map(candidate => <p key={candidate.productId}>Candidate: {candidate.name} · Product ID: {candidate.productId}</p>)}
        {row.online_total && <p>TOTAL ONLINE: {row.stock.allocatedQuantity} → {row.online_total}; committed: {row.stock.committedQuantity}; resulting available: {/^\d+$/.test(row.online_total) ? Number(row.online_total) - row.stock.committedQuantity : 'Invalid total'}. This sets the total; it does not add stock.</p>}
        <label htmlFor={`decision-${row.row}`}>Decision for row {row.row}</label><select id={`decision-${row.row}`} disabled={busy || batch.stale || !['addition', 'match'].includes(row.kind)} value={choices[row.row] ? 'apply' : 'skip'} onChange={event => { setChoices({ ...choices, [row.row]: event.target.value === 'apply' }); setStocks({ ...stocks, [row.row]: false }); }}><option value="skip">Skip</option><option value="apply">{row.kind === 'match' ? 'Update matched private draft' : 'Add to private draft'}</option></select>
        {row.online_total && <label className="capability-choice"><input type="checkbox" disabled={busy || batch.stale || !choices[row.row]} checked={stocks[row.row] ?? false} onChange={event => setStocks({ ...stocks, [row.row]: event.target.checked })} aria-label={`Review online total for row ${row.row}`} /> I reviewed this TOTAL ONLINE allocation, including commitments.</label>}
      </section>)}
      {error && <p role="alert">{error}</p>}
      <div className="actions"><button disabled={busy || batch.stale || !Object.values(choices).some(Boolean)} onClick={async () => { setBusy(true); setError(''); try {
        await apply({ businessId, importId, decisions: batch.rows.map(row => ({ row: row.row, action: choices[row.row] ? 'apply' as const : 'skip' as const, stockReviewed: !!stocks[row.row] })) });
      } catch (error) { setError(failure(error)); } finally { setBusy(false); } }}>{busy ? 'Applying…' : 'Apply reviewed changes'}</button></div>
    </>}
    <Link href={`/dashboard/${businessId}/products/import`}>Start another import</Link>
  </>;
}
