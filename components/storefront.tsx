'use client';

import { createContext, useContext, useState } from 'react';
import { ConvexProvider, ConvexReactClient, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { WebsiteContent } from './website-content';
import { PublishedProducts } from './published-products';
import { CapabilityAvailability } from './capability-availability';
import { StorefrontAnalytics } from './storefront-analytics';
import { StorefrontForms } from './storefront-forms';

type BusinessContext = { businessId: Id<'businesses'>; hostname: string };
type PublishedSite = NonNullable<FunctionReturnType<typeof api.sites.published>>;
const StorefrontBusiness = createContext<BusinessContext | null>(null);

export function useStorefrontBusiness() {
  const context = useContext(StorefrontBusiness);
  if (!context) throw new Error('Storefront business context is required.');
  return context;
}

export function usePublishedWebsite() {
  const { businessId, hostname } = useStorefrontBusiness();
  return useQuery(api.sites.published, { businessId, hostname });
}

export function Storefront({ initialSite }: { initialSite: PublishedSite }) {
  const [client] = useState(() => new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL!));
  const context = { businessId: initialSite.businessId, hostname: initialSite.hostname };
  return <ConvexProvider client={client}><StorefrontBusiness value={context}><PublishedWebsite initialSite={initialSite} /></StorefrontBusiness></ConvexProvider>;
}

function PublishedWebsite({ initialSite }: { initialSite: PublishedSite }) {
  const live = usePublishedWebsite();
  const site = live === undefined ? initialSite : live;
  if (!site) return <main className="hero"><h1>Website unavailable</h1><p>This website is no longer available at this address.</p></main>;
  return <><StorefrontAnalytics businessId={site.businessId} hostname={site.hostname} /><WebsiteContent as="main" content={site} image={(id, alt, className) => <img key={id} className={className} src={`${site.mediaBase}/media/published?businessId=${site.businessId}&mediaId=${id}&hostname=${site.hostname}`} alt={alt} loading="lazy" decoding="async" />}><CapabilityAvailability capabilities={site.capabilities} business={{ businessId: site.businessId, hostname: site.hostname }} forms={<StorefrontForms />} />{site.capabilities.commerce && <PublishedProducts businessId={site.businessId} hostname={site.hostname} mediaBase={site.mediaBase} />}</WebsiteContent></>;
}
