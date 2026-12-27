'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, usePaginatedQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { OwnerWorkspace } from './workspace';
import { OnlineStock } from './online-stock';
import { ImageUpload, PrivateImage } from './website-images';
import { AssortmentPhotoUpload, AssortmentTools } from './assortment';

type Draft = FunctionReturnType<typeof api.products.get>;
type Variant = { id?: Id<'productVariants'>; size: string; color: string; price: string };
function failure(error: unknown) {
  return error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to save. Check your connection and owner access, then try again.';
}
const rupees = (value?: number) => value === undefined ? '' : (value / 100).toFixed(2);
function paise(value: string) {
  if (!value.trim()) return undefined;
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error('Enter INR prices with at most two decimal places.');
  return Math.round(Number(value) * 100);
}

export function OwnerProducts({ businessId }: { businessId: string }) {
  return <OwnerWorkspace businessId={businessId} destination={`/dashboard/${businessId}/products`}><Catalog businessId={businessId as Id<'businesses'>} /></OwnerWorkspace>;
}

function Catalog({ businessId }: { businessId: Id<'businesses'> }) {
  const { results, status, loadMore } = usePaginatedQuery(api.products.list, { businessId }, { initialNumItems: 20 });
  const website = useQuery(api.sites.getDraft, { businessId });
  const [selected, setSelected] = useState<Id<'products'> | 'new' | null>(null);
  if (!website) return <p>Loading products…</p>;
  return <>
    <Link href={`/dashboard/${businessId}`}>Back to business</Link><h1>Products</h1>
    <p className="phone-only notice">Update individual online allocations here. Use a desktop for product editing and bulk catalog work.</p>
    <p className="desktop-only">Prepare your online assortment. Photos and listings do not allocate stock. Open a saved product to maintain its online allocation.</p>
    <p>Published listings appear when merchandise sales are published on your website.</p>
    <div className="actions desktop-only"><button onClick={() => setSelected('new')}>New product</button><Link href={`/dashboard/${businessId}/products/import`}>Import spreadsheet</Link></div>
    <div className="desktop-only"><AssortmentPhotoUpload businessId={businessId} mediaBase={website.mediaBase} />
    <AssortmentTools businessId={businessId} mediaBase={website.mediaBase} products={results} /></div>
    <section aria-label="Product drafts"><h2>Your assortment</h2>
      {results.map(p => <div className="card" key={p.productId}>
        <h3>{p.name || 'Untitled product'}</h3>
        <span className="status">{p.isPublished ? p.publishedRevision === p.revision ? 'Published' : 'Published · draft changes' : 'Draft'}</span>
        <div className="actions"><button className="secondary" onClick={() => setSelected(p.productId)}><span className="desktop-only">Edit {p.name || 'untitled product'}</span><span className="phone-only">Update stock: {p.name || 'untitled product'}</span></button></div>
      </div>)}
      {status === 'CanLoadMore' && <button onClick={() => loadMore(20)}>Load more products</button>}
      {status === 'LoadingFirstPage' && <p>Loading products…</p>}
    </section>
    {selected && (selected === 'new'
      ? <ProductEditor key="new" businessId={businessId} mediaBase={website.mediaBase} onSaved={setSelected} />
      : <ExistingProduct key={selected} businessId={businessId} productId={selected} />)}
  </>;
}

function ExistingProduct({ businessId, productId }: { businessId: Id<'businesses'>; productId: Id<'products'> }) {
  const draft = useQuery(api.products.get, { businessId, productId });
  if (!draft) return <p>Loading product…</p>;
  return <ProductEditor key={productId} businessId={businessId} mediaBase={draft.mediaBase} initial={draft} />;
}

function ProductEditor({ businessId, mediaBase, initial, onSaved }: { businessId: Id<'businesses'>; mediaBase: string; initial?: Draft; onSaved?: (id: Id<'products'>) => void }) {
  const save = useMutation(api.products.save), review = useMutation(api.products.review), publish = useMutation(api.products.publish);
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [price, setPrice] = useState(rupees(initial?.pricePaise));
  const [photoIds, setPhotoIds] = useState<Id<'media'>[]>(initial?.photoIds ?? []);
  const [variants, setVariants] = useState<Variant[]>(initial?.variants.map(v => ({ ...v, price: rupees(v.priceOverridePaise) })) ?? []);
  const [revision, setRevision] = useState(initial?.revision);
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(initial ? 'Product draft saved. Your published listing has not changed.' : '');
  const [preview, setPreview] = useState<FunctionReturnType<typeof api.products.review> | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage('');
    try {
      const saved = await save({ businessId, productId: initial?.productId, revision, name, description, photoIds, pricePaise: paise(price),
        variants: variants.map(v => ({ id: v.id, size: v.size, color: v.color, priceOverridePaise: paise(v.price) })),
      });
      setRevision(saved.revision);
      setVariants(saved.variants.map(v => ({ ...v, price: rupees(v.priceOverridePaise) })));
      setDirty(false); setPreview(null);
      setMessage('Product draft saved. Your published listing has not changed.');
      onSaved?.(saved.productId);
    } catch (error) { setMessage(error instanceof ConvexError ? failure(error) : error instanceof Error ? error.message : failure(error)); }
    finally { setBusy(false); }
  }
  function updateVariant(index: number, key: 'size' | 'color' | 'price', value: string) {
    setVariants(variants.map((v, i) => i === index ? { ...v, [key]: value } : v)); setDirty(true);
  }
  async function inspect() {
    if (!initial) return;
    setBusy(true); setMessage('');
    try { setPreview(await review({ businessId, productId: initial.productId })); }
    catch (error) { setMessage(failure(error)); }
    finally { setBusy(false); }
  }
  async function publishProduct() {
    if (!initial || !preview) return;
    setBusy(true); setMessage('');
    try { await publish({ businessId, productId: initial.productId, revision: preview.revision }); setMessage('Product published.'); }
    catch (error) { setMessage(failure(error)); }
    finally { setBusy(false); }
  }

  return <><section className="card desktop-only" aria-label="Product editor">
    <h2>{initial ? 'Edit product' : 'New product draft'}</h2>
    {initial && <p className="customer-notes">Product ID for spreadsheet matching: {initial.productId}</p>}
    <form onSubmit={submit} onChange={() => setDirty(true)}><fieldset disabled={busy}>
      <legend>Product details</legend>
      <label htmlFor="product-name">Product name</label><input id="product-name" value={name} onChange={e => setName(e.target.value)} maxLength={120} />
      <label htmlFor="product-description">Description</label><textarea id="product-description" value={description} onChange={e => setDescription(e.target.value)} maxLength={4000} />
      <label htmlFor="product-price">Shared price (INR)</label><input id="product-price" inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} placeholder="1299.50" />
      <section aria-label="Product photos"><h3>Product photos</h3><p>Group up to 12 photos for this product. Removing a draft photo leaves its published placement intact until you publish again.</p>
        <div className="product-photos">{photoIds.map((id, i) => <div key={id}>
          <PrivateImage businessId={businessId} mediaBase={mediaBase} mediaId={id} alt={`Product photo ${i + 1}`} className="editor-image" />
          <button type="button" className="secondary" onClick={() => { setPhotoIds(photoIds.filter(photo => photo !== id)); setDirty(true); }}>Remove product photo {i + 1}</button>
        </div>)}</div>
        {photoIds.length < 12 && <ImageUpload businessId={businessId} mediaBase={mediaBase} label="Product photo" onBusy={setBusy} onChange={id => { if (id) { setPhotoIds([...photoIds, id]); setDirty(true); } }} />}
      </section>
      <h3>Size and color variants</h3><p>Leave an override empty to use the shared price. No stock is created by adding a variant.</p>
      {variants.map((v, i) => <fieldset key={v.id ?? i}>
        <legend>Variant {i + 1}</legend>
        {v.id && <p className="customer-notes">Variant ID for spreadsheet matching: {v.id}</p>}
        <label htmlFor={`size-${i}`}>Size</label><input id={`size-${i}`} value={v.size} onChange={e => updateVariant(i, 'size', e.target.value)} maxLength={80} />
        <label htmlFor={`color-${i}`}>Color</label><input id={`color-${i}`} value={v.color} onChange={e => updateVariant(i, 'color', e.target.value)} maxLength={80} />
        <label htmlFor={`override-${i}`}>Price override (INR)</label><input id={`override-${i}`} inputMode="decimal" value={v.price} onChange={e => updateVariant(i, 'price', e.target.value)} />
        <button type="button" className="secondary" onClick={() => { setVariants(variants.filter((_, index) => index !== i)); setDirty(true); }}>Remove variant {i + 1}</button>
      </fieldset>)}
      <div className="actions">
        <button type="button" className="secondary" disabled={variants.length >= 100} onClick={() => { setVariants([...variants, { size: '', color: '', price: '' }]); setDirty(true); }}>Add variant</button>
        <button>Save product draft</button>
      </div>
    </fieldset></form>
    <p role="status">{message}</p>
    <p>Review uses the saved draft. Save your edits before reviewing.</p>
    <div className="actions">
      <button className="secondary" disabled={busy || dirty || !initial} onClick={() => void inspect()}>Review saved product</button>
      <button disabled={busy || dirty || !preview || !!preview.problems.length || preview.revision !== revision} onClick={() => void publishProduct()}>Publish product</button>
    </div>
    {preview && <section className="card" aria-label="Product review">
      <h3>{preview.name || 'Untitled product'}</h3><p>{preview.description}</p>
      <div className="product-photos">{preview.photoIds.map((id, i) => <PrivateImage key={id} businessId={businessId} mediaBase={mediaBase} mediaId={id} alt={`Review photo ${i + 1}`} className="editor-image" />)}</div>
      <p>Shared price: ₹{rupees(preview.pricePaise)}</p>
      {preview.variants.map(v => <p key={v.id}>{v.size} · {v.color} · ₹{rupees(v.priceOverridePaise ?? preview.pricePaise)}</p>)}
      {preview.problems.length ? <ul>{preview.problems.map(problem => <li key={problem}>{problem}</li>)}</ul> : <p>Ready to publish.</p>}
      <p>Publishing product details leaves online stock allocations unchanged.</p>
    </section>}
  </section>
    {initial && <OnlineStock businessId={businessId} productId={initial.productId} />}
  </>;
}
