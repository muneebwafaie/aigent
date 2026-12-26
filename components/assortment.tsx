'use client';

import { useId, useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { PrivateImage, uploadBusinessImage } from './website-images';

type Product = FunctionReturnType<typeof api.products.list>['page'][number];
type Reference = Pick<Product, 'productId' | 'revision'>;
type Draft = FunctionReturnType<typeof api.products.get>;
const reference = (p: Reference): Reference => ({ productId: p.productId, revision: p.revision });
const money = (value?: number) => value === undefined ? 'Missing price' : `₹${(value / 100).toFixed(2)}`;
function failure(error: unknown) {
  return error instanceof ConvexError && typeof error.data === 'string' ? error.data : error instanceof Error ? error.message : 'Unable to save. Check your connection and owner access, then try again.';
}

export function AssortmentPhotoUpload({ businessId, mediaBase }: { businessId: Id<'businesses'>; mediaBase: string }) {
  const { getToken } = useAuth();
  const create = useMutation(api.products.createPhotoDrafts);
  const inputId = useId();
  const [photos, setPhotos] = useState<{ mediaId: Id<'media'>; filename: string; group: string }[]>([]);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  async function upload(files: File[]) {
    if (!files.length) return;
    if (files.length + photos.length > 60) { setMessage('Choose up to 60 photos per batch.'); return; }
    setBusy(true); setMessage('');
    let uploaded = 0;
    const errors: string[] = [];
    try {
      for (const file of files) {
        try {
          const mediaId = await uploadBusinessImage(file, businessId, mediaBase, await getToken({ template: 'convex' }));
          setPhotos(previous => [...previous, { mediaId, filename: file.name, group: 'Product 1' }]);
          uploaded++;
        } catch (error) { errors.push(`${file.name}: ${failure(error)}`); }
      }
      setMessage(`${uploaded} photos uploaded. Assign product groups, then save.${errors.length ? ` ${errors.join(' ')}` : ''}`);
    } finally { setBusy(false); }
  }
  async function save() {
    setBusy(true); setMessage('');
    try {
      const groups = new Map<string, Id<'media'>[]>();
      for (const photo of photos) {
        const name = photo.group.trim();
        groups.set(name, [...(groups.get(name) ?? []), photo.mediaId]);
      }
      const saved = await create({ businessId, groups: Array.from(groups, ([name, photoIds]) => ({ name, photoIds })) });
      setPhotos([]);
      setMessage(`${saved.length} product drafts saved. Photos stay private until publication.`);
    } catch (error) { setMessage(failure(error)); }
    finally { setBusy(false); }
  }
  return <section className="card" aria-label="Batch photo preparation">
    <h2>Start from phone photos</h2>
    <p>Choose photos for several products at once. Give photos the same product group to keep them together; each group becomes a product draft.</p>
    <p>Up to 60 photos and 20 groups per batch, with 12 photos per product. PNG, JPEG or WebP, up to 2 MB each. These are input limits, not plan allowances.</p>
    <fieldset disabled={busy} className="editor-fields">
      <label htmlFor={inputId}>Assortment photos</label>
      <input id={inputId} type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; void upload(files); }} />
      {photos.length > 0 && <>
        <p>Save groups before leaving. Unsaved placements are not restored after reload; uploaded files remain private.</p>
        <div className="grid">{photos.map((photo, index) => <div className="card" key={photo.mediaId}>
          <PrivateImage businessId={businessId} mediaBase={mediaBase} mediaId={photo.mediaId} alt={photo.filename} className="editor-image" />
          <label htmlFor={`${inputId}-${photo.mediaId}`}>Product group for {photo.filename}</label>
          <input id={`${inputId}-${photo.mediaId}`} value={photo.group} maxLength={120} onChange={e => setPhotos(photos.map(p => p.mediaId === photo.mediaId ? { ...p, group: e.target.value } : p))} />
          <button className="secondary" onClick={() => setPhotos(photos.filter(p => p.mediaId !== photo.mediaId))}>Discard uploaded photo {index + 1}</button>
        </div>)}</div>
        <button onClick={() => void save()}>Save grouped photo drafts</button>
      </>}
    </fieldset>
    {busy && <p role="status">Preparing photos…</p>}
    <p role="status">{message}</p>
  </section>;
}

export function AssortmentTools({ businessId, mediaBase, products }: { businessId: Id<'businesses'>; mediaBase: string; products: Product[] }) {
  const apply = useMutation(api.products.applySharedDetails), review = useMutation(api.products.reviewMany), publish = useMutation(api.products.publishMany);
  const [selected, setSelected] = useState<Reference[]>([]);
  const [description, setDescription] = useState(''), [price, setPrice] = useState('');
  const [applyDescription, setApplyDescription] = useState(false), [applyPrice, setApplyPrice] = useState(false);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [reviewed, setReviewed] = useState<FunctionReturnType<typeof api.products.reviewMany> | null>(null);
  const id = useId();
  function choose(next: Reference[]) { setSelected(next); setReviewed(null); setMessage(''); }
  async function applyFields() {
    setBusy(true); setMessage(''); setReviewed(null);
    try {
      if (applyPrice && price.trim() && !/^\d+(\.\d{1,2})?$/.test(price)) throw new Error('Enter INR prices with at most two decimal places.');
      const saved = await apply({ businessId, products: selected, ...(applyDescription ? { description } : {}), ...(applyPrice ? { pricePaise: price.trim() ? Math.round(Number(price) * 100) : null } : {}) });
      setSelected(saved);
      setMessage(`${saved.length} drafts updated. Unselected fields and published listings are unchanged.`);
    } catch (error) { setMessage(failure(error)); }
    finally { setBusy(false); }
  }
  async function inspect() {
    setBusy(true); setMessage(''); setReviewed(null);
    try {
      // A review explicitly loads the current saved versions, including individual exceptions.
      // Applying shared edits instead retains the revisions captured when they were selected.
      const current = selected.map(p => reference(products.find(row => row.productId === p.productId) ?? p));
      const result = await review({ businessId, products: current });
      setSelected(result.map(reference)); setReviewed(result);
    } catch (error) { setMessage(failure(error)); }
    finally { setBusy(false); }
  }
  async function publishCompleted() {
    if (!reviewed) return;
    setBusy(true); setMessage('');
    try {
      const result = await publish({ businessId, products: reviewed.map(reference) });
      setMessage(`${result.published} products published; ${result.incomplete} incomplete draft${result.incomplete === 1 ? '' : 's'} left private.`);
      setReviewed(null);
    } catch (error) { setMessage(failure(error)); }
    finally { setBusy(false); }
  }
  return <>
    <section className="card" aria-label="Bulk product details">
      <h2>Shared details and assortment review</h2>
      <p>Select up to 20 saved drafts. Only checked fields are applied. Edit individual products below for names, size/color variants, price overrides and other exceptions.</p>
      <fieldset disabled={busy} className="editor-fields">
        <div className="actions">
          <button className="secondary" disabled={!products.length || products.length > 20} onClick={() => choose(products.map(reference))}>Select all loaded drafts</button>
          <button className="secondary" disabled={!selected.length} onClick={() => choose([])}>Clear selection</button>
        </div>
        {products.map(product => <label className="capability-choice" key={product.productId}>
          <input type="checkbox" checked={selected.some(p => p.productId === product.productId)} disabled={selected.length >= 20 && !selected.some(p => p.productId === product.productId)} onChange={e => choose(e.target.checked ? [...selected, reference(product)] : selected.filter(p => p.productId !== product.productId))} />
          Select {product.name || 'untitled product'}
        </label>)}
        <p>{selected.length} drafts selected. Load more products below to find additional drafts.</p>
        <div onChange={() => setReviewed(null)}>
          <label className="capability-choice"><input type="checkbox" checked={applyDescription} onChange={e => setApplyDescription(e.target.checked)} />Apply description</label>
          <label htmlFor={`${id}-description`}>Shared description for selected products</label>
          <textarea id={`${id}-description`} value={description} disabled={!applyDescription} maxLength={4000} onChange={e => setDescription(e.target.value)} />
          <label className="capability-choice"><input type="checkbox" checked={applyPrice} onChange={e => setApplyPrice(e.target.checked)} />Apply shared price</label>
          <label htmlFor={`${id}-price`}>Shared INR price for selected products</label>
          <input id={`${id}-price`} inputMode="decimal" value={price} disabled={!applyPrice} onChange={e => setPrice(e.target.value)} />
          <p>A checked empty description or price clears that field. Variant price overrides are preserved.</p>
        </div>
        <div className="actions">
          <button disabled={!selected.length || !applyDescription && !applyPrice} onClick={() => void applyFields()}>Apply selected fields</button>
          <button className="secondary" disabled={!selected.length} onClick={() => void inspect()}>Review selected drafts</button>
          <button disabled={!reviewed?.some(p => !p.problems.length)} onClick={() => void publishCompleted()}>Publish completed drafts</button>
        </div>
      </fieldset>
      <p>Review shows saved details. Apply shared fields and save individual edits before reviewing. Incomplete drafts stay private; existing published listings retain their previous details.</p>
      <p role="status">{message}</p>
      {reviewed && <section aria-label="Assortment review"><h3>Review your assortment</h3>
        {reviewed.map(draft => <article className="card" key={draft.productId} aria-label={`Review ${draft.name || 'untitled product'}`}>
          <h4>{draft.name || 'Untitled product'}</h4><p>{draft.description || 'Missing description'}</p><p>Shared price: {money(draft.pricePaise)}</p>
          <div className="product-photos">{draft.photoIds.map((mediaId, i) => <PrivateImage key={mediaId} businessId={businessId} mediaBase={mediaBase} mediaId={mediaId} alt={`${draft.name}, review photo ${i + 1}`} className="editor-image" />)}</div>
          {draft.variants.map(v => <p key={v.id}>{v.size} · {v.color} · {money(v.priceOverridePaise ?? draft.pricePaise)}</p>)}
          {draft.problems.length ? <ul>{draft.problems.map(problem => <li key={problem}>{problem}</li>)}</ul> : <p>Ready to publish.</p>}
          {draft.isPublished && <p>Your existing listing stays live until a complete draft is published.</p>}
        </article>)}
      </section>}
    </section>
    <PhotoRegrouping businessId={businessId} mediaBase={mediaBase} products={products} />
  </>;
}

function PhotoRegrouping({ businessId, mediaBase, products }: { businessId: Id<'businesses'>; mediaBase: string; products: Product[] }) {
  const [sourceId, setSourceId] = useState<Id<'products'> | ''>('');
  const draft = useQuery(api.products.get, sourceId ? { businessId, productId: sourceId } : 'skip');
  const id = useId();
  return <section className="card" aria-label="Photo regrouping">
    <h2>Regroup saved photos</h2><p>Move photos into another product draft, or split photos into a new draft. Product details, variants and published images stay in place until you review and publish changes.</p>
    <label htmlFor={id}>Regroup photos from</label>
    <select id={id} value={sourceId} onChange={e => setSourceId(e.target.value as Id<'products'> | '')}>
      <option value="">Choose a saved product</option>
      {products.map(p => <option key={p.productId} value={p.productId}>{p.name || 'Untitled product'}</option>)}
    </select>
    {sourceId && !draft && <p>Loading saved photos…</p>}
    {draft && <PhotoMover key={draft.productId} businessId={businessId} mediaBase={mediaBase} initial={draft} products={products} />}
  </section>;
}

function PhotoMover({ businessId, mediaBase, initial, products }: { businessId: Id<'businesses'>; mediaBase: string; initial: Draft; products: Product[] }) {
  const move = useMutation(api.products.regroupPhotos);
  const [draft, setDraft] = useState(initial);
  const [photoIds, setPhotoIds] = useState<Id<'media'>[]>([]);
  const [target, setTarget] = useState<Reference | 'new' | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const id = useId();
  async function submit() {
    if (!target) return;
    setBusy(true); setMessage('');
    try {
      const result = await move({ businessId, source: reference(draft), ...(target === 'new' ? { newName: name } : { target }), photoIds });
      setDraft(result.source); setPhotoIds([]); setTarget(null); setName('');
      setMessage('Photos moved between saved drafts. Published listings have not changed.');
    } catch (error) { setMessage(failure(error)); }
    finally { setBusy(false); }
  }
  return <>
    <fieldset disabled={busy} className="editor-fields">
      {initial.revision !== draft.revision && <p className="notice">The saved photo group changed. Reload it before moving photos.</p>}
      <button className="secondary" onClick={() => { setDraft(initial); setPhotoIds([]); setTarget(null); setMessage('Saved photo group reloaded.'); }}>Reload saved photo group</button>
      <div className="product-photos">{draft.photoIds.map((mediaId, index) => <div key={mediaId}>
        <PrivateImage businessId={businessId} mediaBase={mediaBase} mediaId={mediaId} alt={`Saved photo ${index + 1}`} className="editor-image" />
        <label className="capability-choice"><input type="checkbox" checked={photoIds.includes(mediaId)} onChange={e => setPhotoIds(e.target.checked ? [...photoIds, mediaId] : photoIds.filter(id => id !== mediaId))} />Select photo {index + 1} to move</label>
      </div>)}</div>
      {!draft.photoIds.length && <p>This draft has no photos. Add photos through its product editor or move photos from another group.</p>}
      <label htmlFor={`${id}-target`}>Move photos to</label>
      <select id={`${id}-target`} value={target === 'new' ? 'new' : target?.productId ?? ''} onChange={e => { const p = products.find(p => p.productId === e.target.value); setTarget(e.target.value === 'new' ? 'new' : p ? reference(p) : null); }}>
        <option value="">Choose a destination</option><option value="new">New product draft</option>
        {products.filter(p => p.productId !== draft.productId).map(p => <option key={p.productId} value={p.productId}>{p.name || 'Untitled product'}</option>)}
      </select>
      {target === 'new' && <><label htmlFor={`${id}-name`}>New product group name</label><input id={`${id}-name`} value={name} maxLength={120} onChange={e => setName(e.target.value)} /></>}
      <div className="actions"><button disabled={!photoIds.length || !target || target === 'new' && !name.trim() || initial.revision !== draft.revision} onClick={() => void submit()}>Move selected photos</button></div>
    </fieldset>
    <p role="status">{message}</p>
  </>;
}
