'use client';

import { Component, type ReactNode, useState, useEffect, type FormEvent } from 'react';
import Link from 'next/link';
import { useConvexAuth, useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { WebsitePanel } from './website-panel';
import { CapabilityPanel } from './capability-panel';
import { PhoneOverview } from './business-activity';

// The provider adapter supplies verified sessions. Permission decisions stay in Convex.
export function OwnerWorkspace({ businessId, children, destination, storefrontOrigin }: { businessId?: string; children?: ReactNode; destination?: string; storefrontOrigin?: { protocol: string; port: string } }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const [connectionDelayed, setConnectionDelayed] = useState(false);
  useEffect(() => {
    if (!isLoading) { setConnectionDelayed(false); return; }
    const timer = setTimeout(() => setConnectionDelayed(true), 10000);
    return () => clearTimeout(timer);
  }, [isLoading]);
  if (isLoading && !connectionDelayed) return <p role="status">Connecting to your workspace…</p>;
  if (isLoading || !isAuthenticated) return <section className="card"><h2>Sign in again to continue</h2><p>We could not verify your workspace session. Check your connection or sign in again. Your saved business data is safe.</p><Link className="button" href={`/sign-in?reauth=1&returnTo=${encodeURIComponent(destination ?? (businessId ? `/dashboard/${businessId}` : '/dashboard'))}`}>Sign in again</Link></section>;
  return <WorkspaceErrorBoundary key={destination ?? businessId ?? 'list'}>{children ?? (businessId ? <Business businessId={businessId as Id<'businesses'>} storefrontOrigin={storefrontOrigin} /> : <BusinessList />)}</WorkspaceErrorBoundary>;
}

function BusinessList() {
  const businesses = useQuery(api.workspaces.list);
  if (businesses === undefined) return <p role="status">Loading your businesses…</p>;
  if (!businesses.length) return <section className="card"><h2>No workspace connected</h2><p>You are signed in, but this account has no active owner membership. Ask your pilot operator to connect the correct account. Signing in does not create a business.</p></section>;
  return <><h1>Your workspaces</h1><p>Choose a business to continue.</p><div className="grid">{businesses.map(b => <section className="card" key={b._id}><span className="status">Basic · {b.pilotStatus}</span><h2><Link href={`/dashboard/${b._id}`}>{b.name}</Link></h2><p>Owner workspace</p></section>)}</div></>;
}

function Business({ businessId, storefrontOrigin }: { businessId: Id<'businesses'>; storefrontOrigin?: { protocol: string; port: string } }) {
  const business = useQuery(api.workspaces.get, { businessId });
  const rename = useMutation(api.workspaces.rename);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  if (!business) return <p role="status">Loading your business…</p>;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setMessage('');
    const name = String(new FormData(event.currentTarget).get('name') ?? '');
    try { await rename({ businessId, name }); setMessage('Business name saved.'); }
    catch { setMessage('Unable to save. Check your connection and owner access, then try again.'); }
    finally { setSaving(false); }
  }
  return <><Link href="/dashboard">All workspaces</Link><div className="actions"><span className="status">Basic · {business.pilotStatus}</span></div><h1>{business.name}</h1><div className="phone-only"><PhoneOverview businessId={businessId} /></div><nav className="actions desktop-only" aria-label="Business"><Link href={`/dashboard/${businessId}/activity`}>Attention and activity</Link><Link href={`/dashboard/${businessId}/finances`}>Recorded finances</Link><Link href={`/dashboard/${businessId}/analytics`}>Website analytics</Link><Link href={`/dashboard/${businessId}/customers`}>Customers</Link><Link href={`/dashboard/${businessId}/forms`}>Inquiry forms</Link></nav><p className="desktop-only">Manage your business and prepare your website for visitors.</p>{business.pilotStatus === 'paused' && <p className="notice">Pilot participation is paused. Contact your pilot operator for next steps.</p>}<section className="card desktop-only"><h2>Business details</h2><p>One physical location · {business.timeZone} · {business.currency}</p><form onSubmit={save}><label htmlFor="business-name">Business name</label><input key={business.name} id="business-name" name="name" defaultValue={business.name} required maxLength={120} /><div className="actions"><button disabled={saving}>{saving ? 'Saving…' : 'Save business name'}</button></div><p role="status">{message}</p></form></section><CapabilityPanel businessId={businessId} /><WebsitePanel businessId={businessId} storefrontOrigin={storefrontOrigin} /></>;
}

class WorkspaceErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <section className="card"><h1>Workspace unavailable</h1><p>This account may not have owner access, or your connection needs attention. No business details are shown.</p><div className="actions"><Link className="button" href="/dashboard">Your workspaces</Link><button className="secondary" onClick={() => this.setState({ failed: false })}>Try again</button></div></section>;
    return this.props.children;
  }
}
