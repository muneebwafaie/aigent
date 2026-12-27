# Website analytics (#32)

Approved seam: the real owner dashboard and anonymous storefront against isolated persisted Convex, including the same public APIs for deterministic authorization/contention checks. The optional external collector is the only substituted system.

## Metric definitions

The owner chooses today, 7 or 30 UTC calendar days, including the current partial day. Website analytics concerns website-origin activity, not all-channel financial reporting.

- **Storefront visits:** one successful published-root load per browser tab per UTC day. Same-tab reloads and mutation retries reuse a random analytics-only identifier. This is not unique people or raw page views; duplicated tabs can copy their original session storage and share an identifier. Browsers without session storage or JavaScript are omitted. No cookie, IP, user agent, contact details, page URL/query/fragment, order reference or private-link token is stored in the analytics data. Owners opening the actual public website count like other browsers; the private owner draft preview never runs the collector.
- **Saved order requests:** distinct persisted website orders created in the period, regardless of later acceptance/rejection. A saved request is neither accepted stock nor a paid sale. Opening/sending WhatsApp does not create another conversion. Exact request retries reuse the existing order.
- **Website bookings:** distinct persisted website appointments created in the period, irrespective of their scheduled service date or later management. Manual phone and walk-in records are excluded by source. A booking is not a collected payment.
- **Saved inquiries:** distinct persisted inquiry submissions created in the period. A rejected validation writes no record and counts nothing. An inquiry is neither an order nor a booking.

Conversions come from authoritative saved records rather than frontend analytics signals. Order command retries reuse one saved record. Existing inquiry and booking commands have no general retry identity: separate successful writes remain separate records, even with repeated content. We do not infer identity or merge people using contact details. Failed operations, reads, confirmation rendering, private management and reloads add no conversion signal. They survive browser collector failures and later capability withdrawal. Relevant published capabilities and historical records determine which workflow metrics appear. No conversion percentage is shown: visits and saved records cannot reliably be linked without collecting more visitor identity, and multiple submissions per visit are possible.

## Pilot limits

Anonymous visit IDs are untrusted: bots can inflate traffic. The server validates active business, registered hostname, current publication and identifier shape, deduplicates atomically, and admits at most 1,000 tab visits per business per UTC day. Saturated days are visibly marked as capped. This bounds persisted writes/storage; it is not bot detection or network-layer denial-of-service protection. A malicious caller can consume the shared business allowance. Traffic is directional, not billing or security evidence.

Traffic daily buckets are scheduled for deletion at UTC midnight 35 calendar days after their bucket date (up to 35 elapsed days for a visit). Business records retain their existing retention rules. Each workflow conversion query explicitly scans at most 1,000 records / 2 MB of serialized record content, plus one sentinel record (Convex limits a document to 1 MiB). It does not rely on advisory backend pagination byte limits. If its entire selected interval cannot be read within that budget, the total is unavailable with advice to select a shorter period; no truncated total is presented as an exact count. Only counts, enabled state and completeness cross the private analytics interface, never transaction contents. Unrecorded shop sales and offline activity are unavailable, not zero.

## Optional PostHog

PostHog Cloud is an implementation choice within the spec's optional examples. There is no account, external destination, deployment or live credential provisioned by this task. Built-in analytics works with integration off. An active owner must explicitly enable the integration, choose US/EU Cloud and supply their existing **public project token**, which is deliberately browser-visible; secret/personal API keys are rejected. Disabling removes the public configuration. Only newly admitted storefront visits are sent as the custom `storefront_visit` event (use that event in the existing project’s insights), with a fresh per-visit random distinct ID, no person profile, GeoIP disabled, no referrer, and credentials omitted. No SDK, autocapture, replay, private-page or conversion payload is installed. Provider delivery is best effort with no retries, backfill or guarantee; it cannot invalidate a saved transaction. PostHog still receives network metadata inherent in a browser request. The owner is responsible for their provider account and any required visitor notices.

The allowlisted endpoint and minimal anonymous capture payload follow the [PostHog capture API](https://posthog.com/docs/api/capture). Tests replace that network boundary before navigation; no live PostHog request or account is required.

## Verification

First red: the real isolated workflow failed at the absent “Website analytics” dashboard link (setup passed; one expected failure after the 120-second action budget). First green: the same workflow and setup passed, **2 checks in 33.2 seconds**, against fixture `/tmp/aigent-e2e-PQgTW9`. It verified persisted inquiry counts, invalid-submission exclusion, independent anonymous contexts, same-tab reload deduplication, owner preview/private order-page exclusion and a phone-sized owner report. Root and Convex TypeScript checks passed. The provider slice then failed at the missing explicit opt-in control (setup passed; one expected failure, 21.6 seconds). Additional provider/isolation/source/limit and production regression evidence follows below.


The first expanded focused run passed the built-in workflow, optional provider/private-link workflow and real manual-source/history workflow (plus setup), with two failures in 2.4 minutes. One was fixture setup attempting to sign an already signed-in owner in again; the unpublished fixture now reuses that authorized identity. The other exposed advisory `maximumBytesRead` behavior in this local backend: 60 large saved inquiries returned an exact 60 instead of triggering the intended pilot limit. Conversion queries now use an explicitly byte/row-bounded indexed iterator and an unavailable result on a sentinel, rather than relying on the pagination option. No transaction contents cross the analytics interface.

The corrected access and limit workflows passed with setup: **3 checks in 1.5 minutes**. This includes independent A/B/outsider/anonymous/revoked-owner operations, business-scoped configuration and totals, publication/hostname/movement checks, simultaneous duplicate visit admission, exactly 1,000 admitted visits from 1,001 attempts, and a visible capped day. Sixty actual persisted large inquiries then exhausted the explicit report budget and rendered unavailable across reload, while the owner submission list still exposed all 60 records. Public traffic saturation did not block inquiry persistence.

No live PostHog receipt/account was exercised; its HTTP collector was substituted with a failing response. The 35-day scheduled expiry is registered on the real backend but was not advanced 35 days during E2E. Anonymous traffic is not bot-proof and can exhaust a business's allowance. These are pilot limits, not claims of verified unique people, guaranteed external delivery, or all-channel reporting.

Merged integration `cefeb60` (#16 acceptance and #24 prospective appointment review) at `aad6198` before final production regression. The sole conflict retained both the diagnostic `bookingPolicy` snapshot and the analytics business/source index. The real accepted-order journey now checks one saved request before acceptance and one afterward, including repeated completed acceptance while payment remains unpaid. Pickup/private-link/retry journeys additionally assert saved totals of one and two, including after commerce withdrawal. No order transition hook or alternate acceptance path was added.


The affected production selection on `aad6198` plus the added acceptance assertions passed **all 53 checks in 15.1 minutes**, including the optimized Next build:

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- analytics.spec.ts orders.spec.ts appointments.spec.ts appointment-availability.spec.ts staff-appointments.spec.ts forms.spec.ts storefront.spec.ts access.spec.ts auth-flow.spec.ts
```

Playwright also selected the two `website-media-access.spec.ts` journeys through the access suffix. Coverage includes all five analytics journeys; six pickup/acceptance/import journeys with saved totals before/after retries and acceptance; capacity/staff/manual/block/conflict preservation; inquiry validation/publication/isolation; real session expiry, ended-session recovery and safe navigation; hostname/cache/publication boundaries; media ownership and invalid-image preservation. This is affected production verification, not a new full-repository suite claim. The wrapper completed successfully with no dedicated-development-user cleanup error. Fixture `/tmp/aigent-e2e-Lw3P1u` and backend/runner process group 796711 and Next server group 802984 were removed afterward.


After the 53-check run completed, merged `512e79c` (#23) before final handback. Appointment changes retain the original ID/source and cancellation retains the record. Focused assertions now verify three saved website bookings remain three after visitor and owner cancellations; an actual replacement website booking raises that total to four while a completed cancellation retry leaves it four; and a private UI reschedule plus response-loss retry leaves one saved booking at one. The manual-source analytics journey also moves a real phone record and cancels a real walk-in after publication withdrawal, retaining their sources and the single website conversion. Only these actual changed interactions and the optional collector/private-page interaction are selected for the final post-merge check.


The final post-#23 production check passed **all 5 selected checks in 1.3 minutes**, including the optimized build, on merge `4d868f0` plus these interaction assertions:

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- analytics.spec.ts appointments.spec.ts --grep 'optional PostHog|website booking counts exclude|private cancellation strictly|private rescheduling keeps'
npm run typecheck
npx tsc --noEmit --project convex/tsconfig.json
git diff --check
```

This reran the collector/private-page interaction against the new management page, moved/cancelled actual manual records without promoting them to website conversions, and verified saved totals through actual visitor UI cancellation/rescheduling and response-loss retries. All selected journeys use persisted records and public application interfaces. The wrapper exited successfully after dedicated development-user cleanup; fixture `/tmp/aigent-e2e-WyytI2`, recorded backend/runner PIDs 814154/814411 and reported Next processes were absent afterward. All earlier owned fixtures were also absent. Final root/Convex TypeScript and whitespace checks passed. The hosted smoke cleanup now refuses analytics daily/settings rows to preserve their business scope; that hosted-only guard was not invoked.
