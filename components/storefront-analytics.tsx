'use client';

import { useEffect } from 'react';
import { useMutation } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';

// Mounted only by the published root, never by WebsiteContent (also used in previews).
export function StorefrontAnalytics({ businessId, hostname }: { businessId: Id<'businesses'>; hostname: string }) {
  const record = useMutation(api.analytics.recordVisit);
  useEffect(() => {
    if (window.location.pathname !== '/') return;
    // No storage fallback: omitting a visit is preferable to inflating reloads.
    let visitId: string;
    try {
      const key = `aigent.analytics.${businessId}`;
      const day = Math.floor(Date.now() / 86_400_000);
      const previous = JSON.parse(sessionStorage.getItem(key) ?? 'null');
      visitId = previous?.day === day && typeof previous.visitId === 'string' ? previous.visitId : crypto.randomUUID();
      sessionStorage.setItem(key, JSON.stringify({ day, visitId }));
    } catch { return; }
    void record({ businessId, hostname, visitId }).then(async result => {
      if (!result.recorded || !result.external) return;
      // No SDK/autocapture, URL, identity, business record, or form contents cross this boundary.
      await fetch(`https://${result.external.region}.i.posthog.com/i/v0/e/`, {
        method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(3000),
        body: JSON.stringify({ api_key: result.external.projectToken, distinct_id: crypto.randomUUID(), event: 'storefront_visit',
          properties: { $process_person_profile: false, $geoip_disable: true, $ip: '0.0.0.0' } }),
      });
    }).catch(() => { /* Best effort, no retry/backfill. Transactions and built-in counts are independent. */ });
  }, [businessId, hostname, record]);
  return null;
}
