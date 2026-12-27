# Essential owner workflows on phones (#33)

Phone workspaces lead with an overview of recorded work, relevant website metrics and links to the operational records. The attention/activity destination shares that overview. Historical work remains relevant after a capability is withdrawn. The source panels retain pagination and exact owner-record links retain their backend ownership checks; navigation grants no access.

The overview reuses `businessActivity.snapshot`, `analytics.traffic` and `analytics.conversions`. Attention is explicitly a bounded snapshot, with an incomplete banner whenever source work might be omitted. Empty attention means no items in that snapshot, never a complete-business all-clear. The coverage disclosure explains the source, conflict and stock bounds. Seven-day metrics include the current partial UTC day. Saved requests/bookings are independent of acceptance, fulfillment, attendance and collection; visits are tab visits, not unique people. Unrecorded shop activity is unavailable. Larger conversion selections retain the existing unavailable-total behavior instead of presenting partial counts.

Limited availability has an exact `/dashboard/:businessId/availability` owner destination using the existing breaks/time-off editor, including for relevant historical appointment work. It changes prospective admission without rewriting commitments.

The saved-draft website preview has an exact `/dashboard/:businessId/preview` owner destination and safe sign-in return. It reuses the website renderer and authorized private media. It does not publish or run the storefront visit collector. The published website keeps its own saved content until explicit desktop publication.

Full website editing, hostname changes, capability setup, scheduling configuration, provider settings and bulk catalog preparation belong on desktop. Phones show guidance and retain essential record actions. CSS visibility is a presentation choice, not an authorization boundary: every read and mutation still goes through the existing independently authorized Convex workflow. No alternative order, stock, scheduling, finance or permission implementation is added.

## Approved verification seam

Real phone-sized owner and storefront journeys, plus public application Convex APIs on isolated persisted local Convex with the approved Clerk development instance. Touch, keyboard navigation, overflow, persisted state, contention, stale edits, historical work and desktop controls are checked through observable behavior. No browser preview tools, live messages, transfers or new external resources are used.

Initial overview red: setup passed and the actual inquiry/storefront journey failed at the missing Business overview region (one failed, one passed, 30.9 seconds). Its green run passed both checks in 27.2 seconds, including actual inquiry review, reactive metrics, private saved-draft preview, unchanged published content, safe return navigation, touch target sizing, keyboard activation, phone overflow and desktop editor/preview access.

The stock tracer red passed setup and failed at the absent “Update stock: Phone linen” control (one failed, one passed, 2.6 minutes). The stock green passed both checks in 44.9 seconds: real allocation updates, published reactive availability, two phone sessions contending for the last unit, rejection of the losing request, fulfillment without collection, stale adjustment rejection and review/retry, bulk-import guidance and desktop catalog access. The availability tracer red passed setup and failed at the missing Limited availability link (one failed, one passed, 35.6 seconds). The first availability rerun reached its new destination, then failed on an overly exact selector for the existing nested Break day label (one failed, one passed, 37.8 seconds). The locator now follows the existing public control. The corrected availability journey passed both checks in 49.3 seconds. It verified breaks and time off against an already-open phone storefront, exact booked-term preservation, removal and reload, private-note exclusion, historical website/phone sources after withdrawal, existing owner cancellation, exact new sign-in returns, anonymous/outsider denial and reactive revocation.

Review limits the root overview query to phone viewports, avoiding an invisible operational scan on desktop. Published source destinations remain present while an unpublished capability draft is changed. Phone allocation and desktop product editing share the same stock component, preserving its selection and observed revision when the viewport changes. Final affected and integration evidence follows below.

The final affected development selection passed **all 8 checks in 3.0 minutes**, after the review changes. This includes all three new phone workflows; the existing stock journey across phone/desktop resizing; accepted commercial snapshots and commitment protection; safe return navigation; and the 52-response bounded snapshot with omitted work disclosed on both phone entry and activity views, then the exact oldest response reached through pagination.

```sh
flock /tmp/aigent-local-e2e.lock npm run test:e2e -- mobile.spec.ts stock.spec.ts attention.spec.ts auth-flow.spec.ts orders.spec.ts -g 'phone overview exposes|phone stock and|phone availability changes|owner opens an online allocation on a phone|owner acceptance commits|bounded attention discloses|return navigation accepts'
```

The stronger overflow checks compare document width with the configured phone viewport, including a 320px preview. Touch targets and keyboard activation are exercised in actual Playwright app journeys. Device emulation is the evidence here; physical-device and live-business pilot exercises are separate. No extra manual acceptance gate is added for the verified software workflows. The bounded attention/reporting contracts and historical pre-journal limits remain those documented in attention/activity and analytics notes. Hosted release #7 stays independent; no deployment is performed.

## Final whole-repository production integration

The required single whole-repository production run on `64a149fe62e47b2db01a81cfc49ff15f11f47b0f`, after merging latest integration `a6d19a6da3bca1e8b50db14a4591c1149bd7f273`, completed its optimized Next build and **145 of 146 checks passed in 40.4 minutes**. This was allowed to finish. All three new phone journeys and the affected order, stock, availability, analytics, finances, publication, catalog, media, desktop editor, authorization, revocation and concurrency regressions passed.

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e
```

The sole failure was the pre-existing older-inquiry journey starting its Show more interaction before navigation from the now-populated compact root overview to the full activity page finished. The root and destination both have attention controls; its target detached during navigation and the new destination began with its own initial 20-item view. The test now waits for the exact activity URL and its page heading before expanding the list. All original exact-oldest-response, explicit-review and retained-activity assertions remain. Application code is unchanged by this correction. The targeted production recheck below covers this correction; this is not a claim of one entirely green 146-check run.

The full-run wrapper removed fixture `/tmp/aigent-e2e-ImcOqM` without a dedicated-development-user cleanup error. Its recorded launcher/runner PIDs 898907 and 899132, wrapper/backend group 898841 and Next group 899144 were absent after completion, verified using PID/PPID/PGID/elapsed/command-name metadata only.


The targeted production recheck passed **both checks in 22.4 seconds**, including another optimized build and the complete older-inquiry journey. No application change or assertion removal was needed. The full run and this targeted follow-up provide combined passing evidence for every scenario in the 146-check selection, while retaining the original 145/146 result above.

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- attention.spec.ts -g 'phone owner reviews an exact older inquiry'
npm run typecheck
npx tsc --noEmit --project convex/tsconfig.json
git diff --check
```

Root and Convex TypeScript checks and whitespace checks passed after the final correction. Latest integration remained `a6d19a6da3bca1e8b50db14a4591c1149bd7f273` and was confirmed merged again before handback. All ten owned run fixtures, including recheck `/tmp/aigent-e2e-hIuQJ3`, were absent after wrapper cleanup. Recheck launcher/runner PIDs 913458 and 913692 and recorded Node process IDs were absent; port 3000 had no listener. There was no dedicated-development-user cleanup error. No lasting server, production authentication change, external resource, deployment, DNS change, live transfer/message, push, PR or GitHub mutation was performed.

No remaining observed #33 software-workflow gap is identified by this verification. Phone emulation, the existing explicitly bounded snapshots/reports and the separate hosted/live-pilot work remain the limits stated above.
