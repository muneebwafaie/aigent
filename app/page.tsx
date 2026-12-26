import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { isOwnerHost } from '@/lib/owner-host';
import { normalizeHostname } from '@/convex/lib/hostname';
import { fetchQuery } from 'convex/nextjs';
import { api } from '@/convex/_generated/api';
import { Storefront } from '@/components/storefront';

export default async function Home() {
  // Host is the ingress authority. Forwarded-host and business-context headers are ignored.
  const host = (await headers()).get('host');
  if (!isOwnerHost(host)) {
    const hostname = host && normalizeHostname(host);
    if (!hostname) notFound();
    // fetchQuery uses no-store. headers() makes this render request-specific; no shared tenant cache.
    const site = await fetchQuery(api.sites.resolveHostname, { hostname });
    if (!site) notFound();
    return <Storefront key={`${site.businessId}:${site.hostname}`} initialSite={site} />;
  }
  return <main className="hero"><div className="eyebrow">Basic pilot</div><h1>Your business, in one place</h1><p>A workspace for the website and the work it brings. Sign in with the account your pilot operator has connected to your business.</p><div className="actions"><Link className="button" href="/sign-in">Owner sign in</Link></div><p>Pilot workspaces are set up by the team. Signing in does not create a new business.</p></main>;
}
