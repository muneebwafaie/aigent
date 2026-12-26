'use client';

import { useId, useState } from 'react';
import { usePaginatedQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';

type Product = FunctionReturnType<typeof api.products.published>['page'][number];
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export function PublishedProducts({ businessId, hostname, mediaBase }: { businessId: Id<'businesses'>; hostname: string; mediaBase: string }) {
  const { results, status, loadMore } = usePaginatedQuery(api.products.published, { businessId, hostname }, { initialNumItems: 20 });
  return <section aria-label="Products"><h2>Products</h2>
    {status === 'LoadingFirstPage' && <p>Loading products…</p>}
    {status === 'Exhausted' && !results.length && <p>No products published yet.</p>}
    <div className="grid">{results.map(product => <ProductCard key={product.productId} product={product} businessId={businessId} hostname={hostname} mediaBase={mediaBase} />)}</div>
    {status === 'CanLoadMore' && <button className="secondary" onClick={() => loadMore(20)}>More products</button>}
  </section>;
}

function ProductCard({ product, businessId, hostname, mediaBase }: { product: Product; businessId: Id<'businesses'>; hostname: string; mediaBase: string }) {
  const id = useId();
  const [selectedId, setSelectedId] = useState('');
  const variant = product.variants.find(v => v.id === selectedId);
  return <article className="card product-card" aria-label={product.name}>
    <h3>{product.name}</h3><p>{product.description}</p>
    <div className="product-photos">{product.photoIds.map((mediaId, i) => <img key={mediaId} src={`${mediaBase}/media/published?${new URLSearchParams({ businessId, mediaId, hostname })}`} alt={`${product.name}, photo ${i + 1}`} loading="lazy" decoding="async" />)}</div>
    <label htmlFor={id}>Size and color</label>
    <select id={id} value={variant ? selectedId : ''} onChange={event => setSelectedId(event.target.value)}>
      <option value="">Choose size and color</option>
      {product.variants.map(v => <option key={v.id} value={v.id}>{v.size} · {v.color}</option>)}
    </select>
    <p aria-live="polite">{currency.format((variant?.pricePaise ?? product.pricePaise) / 100)}</p>
    <p aria-live="polite">{variant ? `Available online: ${variant.availableQuantity}` : 'Choose a variant to see online availability.'}</p>
  </article>;
}
