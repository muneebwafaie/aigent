'use client';
import Link from 'next/link';
import type { Id } from '@/convex/_generated/dataModel';
import { OwnerWorkspace } from './workspace';
import { WebsitePanel } from './website-panel';
export function OwnerWebsitePreview({ businessId, storefrontOrigin }: { businessId: string; storefrontOrigin: { protocol: string; port: string } }) {
  return <OwnerWorkspace businessId={businessId} destination={`/dashboard/${businessId}/preview`}><Link href={`/dashboard/${businessId}`}>Back to overview</Link><h1>Website preview</h1><WebsitePanel businessId={businessId as Id<'businesses'>} storefrontOrigin={storefrontOrigin} previewOnly /></OwnerWorkspace>;
}
