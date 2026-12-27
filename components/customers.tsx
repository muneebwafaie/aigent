'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ConvexError } from 'convex/values';
import { useMutation, usePaginatedQuery, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Doc, Id } from '@/convex/_generated/dataModel';
import { CustomerHistory } from './customer-history';
import { OwnerWorkspace } from './workspace';

export function OwnerCustomers({ businessId, customerId }: { businessId: string; customerId?: string }) {
  const destination = `/dashboard/${businessId}/customers${customerId ? `/${customerId}` : ''}`;
  return <OwnerWorkspace businessId={businessId} destination={destination}><Customers businessId={businessId as Id<'businesses'>} customerId={customerId} /></OwnerWorkspace>;
}

function Customers({ businessId, customerId }: { businessId: Id<'businesses'>; customerId?: string }) {
  const business = useQuery(api.workspaces.get, { businessId });
  if (!business) return <p role="status">Loading your business…</p>;
  const root = `/dashboard/${businessId}/customers`;
  return <>
    <Link href={`/dashboard/${businessId}`}>{business.name} workspace</Link>
    {customerId && <div className="actions"><Link href={root}>All customers</Link></div>}
    {customerId === 'new' ? <><h1>Add customer</h1><p>Add an existing relationship. Contact details are optional and this person does not need an account.</p><CustomerForm businessId={businessId} /></> : customerId ? <CustomerDetail businessId={businessId} customerId={customerId as Id<'customers'>} /> : <CustomerList businessId={businessId} />}
  </>;
}

function CustomerList({ businessId }: { businessId: Id<'businesses'> }) {
  const [search, setSearch] = useState('');
  const { results, status, loadMore } = usePaginatedQuery(api.customers.list, { businessId, search }, { initialNumItems: 20 });
  return <>
    <h1>Customers</h1>
    <p>Keep customer details for this business. People sharing a phone number stay separate.</p>
    <div className="actions"><Link className="button" href={`/dashboard/${businessId}/customers/new`}>Add customer</Link><Link href={`/dashboard/${businessId}/customers/import`}>Import customers</Link></div>
    <label htmlFor="find-customers">Find customers</label><input id="find-customers" type="search" value={search} maxLength={160} onChange={event => setSearch(event.target.value)} aria-describedby="customer-search-help" />
    <p id="customer-search-help">Search by name, phone or email. Start with the beginning of a name or number.</p>
    {status === 'LoadingFirstPage' ? <p role="status">Loading customers…</p> : !results.length ? <p>{search.trim() ? 'No matching customers.' : 'No customers yet. Add an existing relationship to get started.'}</p> : <ul className="customer-list">{results.map(customer => <li className="card" key={customer._id}><h2><Link href={`/dashboard/${businessId}/customers/${customer._id}`}>{customer.name}</Link></h2><p>{customer.phone || 'No phone recorded'}{customer.email && <> · {customer.email}</>}</p></li>)}</ul>}
    {(status === 'CanLoadMore' || status === 'LoadingMore') && <button className="secondary" disabled={status !== 'CanLoadMore'} onClick={() => loadMore(20)}>{status === 'LoadingMore' ? 'Loading…' : 'Load more customers'}</button>}
  </>;
}

function CustomerDetail({ businessId, customerId }: { businessId: Id<'businesses'>; customerId: Id<'customers'> }) {
  const customer = useQuery(api.customers.get, { businessId, customerId });
  const [editing, setEditing] = useState(false);
  if (!customer) return <p role="status">Loading customer…</p>;
  return <><h1>{editing ? 'Edit customer' : customer.name}</h1>{editing ? <CustomerForm businessId={businessId} customer={customer} onClose={() => setEditing(false)} /> : <><section className="card" aria-label="Customer details"><dl><dt>Phone</dt><dd>{customer.phone || 'Not recorded'}</dd><dt>Email</dt><dd>{customer.email || 'Not recorded'}</dd><dt>Notes</dt><dd className="customer-notes">{customer.notes || 'No notes'}</dd></dl></section><button onClick={() => setEditing(true)}>Edit customer</button><CustomerHistory key={customerId} businessId={businessId} customerId={customerId} /></>}</>;
}

function CustomerForm({ businessId, customer, onClose }: { businessId: Id<'businesses'>; customer?: Doc<'customers'>; onClose?: () => void }) {
  const create = useMutation(api.customers.create);
  const update = useMutation(api.customers.update);
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSaving(true); setError('');
    try {
      const fields = { businessId, name: String(data.get('name') ?? ''), phone: String(data.get('phone') ?? ''), email: String(data.get('email') ?? ''), notes: String(data.get('notes') ?? '') };
      if (customer) {
        await update({ ...fields, customerId: customer._id });
        onClose?.();
      } else {
        const customerId = await create(fields);
        router.push(`/dashboard/${businessId}/customers/${customerId}`);
      }
    } catch (error) {
      setError(error instanceof ConvexError && typeof error.data === 'string' ? error.data : 'Unable to save. Check your connection and owner access, then try again.');
      setSaving(false);
    }
  }
  return <form onSubmit={save} className="card">
    <label htmlFor="customer-name">Customer name</label><input id="customer-name" name="name" defaultValue={customer?.name} required maxLength={120} autoComplete="off" />
    <label htmlFor="customer-phone">Phone (optional)</label><input id="customer-phone" name="phone" defaultValue={customer?.phone} type="tel" maxLength={40} autoComplete="off" />
    <label htmlFor="customer-email">Email (optional)</label><input id="customer-email" name="email" defaultValue={customer?.email} type="email" maxLength={254} autoComplete="off" />
    <label htmlFor="customer-notes">Notes (optional)</label><textarea id="customer-notes" name="notes" defaultValue={customer?.notes} maxLength={2000} rows={4} />
    {error && <p role="alert">{error}</p>}
    <div className="actions"><button disabled={saving}>{saving ? 'Saving…' : 'Save customer'}</button>{onClose ? <button type="button" className="secondary" onClick={onClose}>Cancel</button> : <Link href={`/dashboard/${businessId}/customers`}>Cancel</Link>}</div>
  </form>;
}
