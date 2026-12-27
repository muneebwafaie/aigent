# Recorded finances (#31)

The owner opens **Recorded finances** from the business workspace. This is a dedicated read-only report over the permanent `orderReceipts`, `orderRefunds` and `appointmentMoney` ledgers and saved orders/appointments. Acceptance, fulfillment, attendance, payment status and refund approval never stand in for cash. There is no new financial write path, generalized transaction framework or public data export.

## Periods and filters

Both selected dates are inclusive UTC calendar days: `[fromDate 00:00Z, dayAfterThroughDate 00:00Z)`. The current day is partial. Dates are independent of business time zone and scheduled appointment date. Defaults cover the last 30 UTC dates; any valid date range can be selected.

- **Requested / booked value:** saved order `totalPaise` and appointment `pricePaise`, for records whose native creation instant falls in the interval. Includes later rejected/cancelled requests/bookings. This is requested value, not sales, recognized revenue or receipts. Later catalog/service edits do not reprice saved records.
- **Current outstanding for that creation cohort:** at query time, accepted orders without confirmed cancellation and uncancelled appointments, minus permanent collection. Full receipts extinguish outstanding even after refund; completed/no-show/fulfilled records without receipts remain outstanding. Requested/rejected/cancelled orders and cancelled appointments have no outstanding collection. This is not an historical balance as of the through date.
- **Gross collected:** permanent receipt amounts whose `recordedAt` falls in the interval, including receipts for records created before it. Original receipt collection survives cancellation and refund.
- **Refunds:** permanent refund entries whose actual `recordedAt` falls in the interval, using the refund's actual external method. Approval alone contributes nothing; original collection can belong to a different period or method.
- **Net money movement:** period gross collection minus period refunds. It can be negative. Neither value minus period cash nor period net determines current outstanding: these metrics intentionally use different cohorts.

Source means the saved original transaction source, never payment location/method. Website pickup paid in cash remains website. Website bookings, phone bookings and walk-ins retain their original source regardless of attendance, payment, cancellation, refund or capability withdrawal.

Method filters select actual cash/UPI/other receipt and refund movements independently. With a method selected, requested/booked value and current outstanding say **Not attributed by method**. They are not zero or a subset assigned from a later/current receipt: unpaid records have no collected method and refunds can use a different method. Choose all methods to see source-scoped value/outstanding. No method/source equivalence is inferred.

## Coverage, completeness and privacy

Current published capabilities (or the draft before first publication) and all-time historical order/appointment presence determine relevance, independently of the selected period/source/method. Empty periods retain historical categories. A capability with no history can show zero recorded activity. In-store merchandise sales are not recorded by Basic: they always say **unavailable**. Combined means only the recorded relevant platform activity, never whole-business income. Phone/walk-in options concern appointments; Basic has no manual merchandise-sale path.

The report is one Convex query snapshot. Business-indexed creation ranges and recording-time ranges bound the selected cohorts. A shared explicit read budget counts at most 1,000 read records / 2 MB serialized document bytes, including historical-presence probes, receipt lookups, cash records and ownership/reference checks; a sentinel may cross the budget. No unbounded collection or advisory pagination byte limit supplies an allegedly exact sum. If the selection exceeds the budget, or an amount/sum cannot be represented safely in integer INR paise, **every total is unavailable**, including the combined total. No prefix/partial sum leaves the query. Narrowing the interval can reduce reads; an individual oversized record or integrity failure may still require investigation. There is no scalable lifetime aggregate/backfill in this pilot.

Each call independently verifies active owner membership and business existence in Convex. Every inspected financial record is checked against that business; linked cash parents and refund receipts are also checked before contributing money. The return projection contains only visibility/completeness and aggregate numeric amounts. Private tokens, contact information, receipt/reference notes, retry keys and audit identities never leave this interface. Existing owner operational histories remain available under their own authorization for reconciliation.

## Verification

Approved seams: owner dashboard and public application Convex APIs against isolated persisted local Convex, using the existing approved Clerk development instance. No internal database fabrication or mock persistence. The first tracer failed TypeScript checking at the absent public `recordedFinances.report` API. The queued focused browser run then passed setup and the complete owner source/method workflow (**2 checks in 34.0s**, fixture `/tmp/aigent-e2e-DJZttM`). It exercised real phone/walk-in bookings, full receipt retry contention, unpaid and cancelled records, mobile rendering, filters, reload and aggregate privacy. Both root and Convex TypeScript passed after the first implementation. Further mixed-ledger/authorization/limit and production evidence follows below.

The initial prepared worktree exactly matched required integration `05b86610c95c6df65eafb24a89bd135ded3a8fa0`. No production authentication, provider, live payment, external resource, deployment, DNS, push, PR or GitHub mutation is authorized or performed.

## Delivery dependency

At initial implementation, #18 delivery fee agreement is not yet on the integration branch. Current order totals are saved pickup totals. The report must use #18's final agreed commercial snapshots when that work lands, distinguishing unresolved quotes from actual agreed charges; it must never manufacture delivery agreements or payments. This dependency will be checked again before handoff and either integrated/tested or recorded as an explicit follow-up.

The mixed-ledger focused check passed setup and its full reconciliation journey (**2 checks in 31.3s**, fixture `/tmp/aigent-e2e-YKRCcc`). Four website requests include a full cash receipt and later separately approved UPI refund, a fulfilled unpaid accepted order, a rejected request and a confirmed unpaid cancellation. Three service records cover website/Other, phone/UPI (later cancelled then refunded in Cash) and unpaid walk-in. Saved value is 615203 paise, current outstanding 165051, gross collections 210052, refunds 165051 and net movement 45001. The independent owner order projection and appointment ledger reconcile to those literals. Same-key concurrent replays preserve a single receipt/refund. Approval alone contributes zero refunds; refund method and source remain independent. A subsequent refund-only UTC day has zero creation-cohort value and zero collections but 45001 refunded and -45001 net movement. This is recorded software behavior using declared external receipts, not real cash/UPI movement or a human business pilot.

The affected production selection passed the optimized build and **25 of 26 checks in 9.2 minutes**:

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- recorded-finances.spec.ts orders.spec.ts appointment-operations.spec.ts analytics.spec.ts
```

All 11 existing order journeys, all five appointment operations journeys, all five analytics journeys, setup and three of the four new report journeys passed. These include the explicit phone and walk-in UPI report filters, mixed order/service ledger matrix, approval-versus-refund behavior, same-key receipt/refund contention, cancelled/unpaid/outstanding distinctions, retained historical relevance, source/method combinations, a midnight refund-only period, gross/refunded/net figures, mobile rendering, privacy projection and actual oversized saved-order completeness handling. Eleven actual 50-line saved requests exhausted the explicit budget: combined and category totals were unavailable across reload, while a narrower empty interval and cash-only movement selection remained exact.

The report access journey denied anonymous, foreign-business, outsider and cross-business owner API calls, verified an empty capability-free business is irrelevant, isolated real A/B data and rejected invalid dates. It then failed at the anonymous navigation expectation: the existing safe return-path allowlist lacked the new `/finances` route, so sign-in fell back to `/dashboard`. The later revocation assertions were not reached in this attempt. `lib/owner-navigation.ts` now allows precisely the finances destination, retaining the existing strict path validation. The focused retry also checks authenticated return to that report despite external redirect input, invalid finances suffix/query rejection, and the existing authentication/reconnection workflows. It does not repeat passing unrelated ledger checks merely to increase counts.

The wrapper completed dedicated development-user cleanup and removed production fixture `/tmp/aigent-e2e-12X4G9`. Its recorded live runner/backend/Next processes and Next group `855955` were absent after completion. The exited backend process `855626` remained as a defunct child adopted by systemd (PID `906`); it was not a live server and had no surviving owned runner. It cannot be reaped by this worktree's agent. Earlier focused fixtures `/tmp/aigent-e2e-DJZttM` and `/tmp/aigent-e2e-YKRCcc` and their recorded live process IDs were also absent.


The focused production recheck passed the optimized build and **all 6 selected checks in 1.1 minutes**, including the previously blocked complete report-access journey:

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- recorded-finances.spec.ts auth-flow.spec.ts sessions.spec.ts --grep 'recorded finances independently|email verification|return navigation|sign-out hides|reconnect an unavailable'
```

This proves independent anonymous/outsider/foreign/revoked-owner report denial, actual business isolation, irrelevant capability-free workspace behavior, invalid reporting-date rejection, anonymous preservation of the exact finances destination, authenticated safe report return despite external redirect input, and disappearance of report amounts after revocation. Existing email-code, strict navigation (including invalid finances suffixes/queries), sign-out and reconnection workflows passed. The original 25 passing checks and this targeted retry are separate runs; this is not a claim of a single uninterrupted 26-check green selection or a fresh full-repository suite.

The wrapper completed without a dedicated-development-identity cleanup error. Fixture `/tmp/aigent-e2e-QTKfyA`, recorded runner/backend IDs `865327`, `865342`, `865667`, and Next IDs/group `865679`, `865919` were absent after completion. No lasting owned server, deployment or production resource change remained.

After the focused run finished, merged latest integration `0d5bdee` (#29 deliberate customer history) at merge `7563a80`. The sole conflict was two append-only, disjoint CSS blocks: both `.finance-amounts` and `.customer-history` selectors were preserved verbatim. Generated APIs include both modules; the additive customer association tables, appointment business index and hosted smoke-cleanup refusal guards were retained. The merge changes no report implementation, owner report route/navigation allowlist, source financial writes or report indexes. Consequently passing financial/browser workflows were not repeated solely for this additive merge; final root and Convex TypeScript and whitespace checks cover the integrated tree.

Final integration check: #18 delivery agreements/final charges have not landed at `0d5bdee`. The explicit follow-up remains to reconcile final agreed delivery charges and unresolved quotations when #18 integrates; this report currently covers real saved pickup totals and never invents delivery agreements or receipts. This is the remaining dependency, not verified delivery support. Full receipts/refunds, integer INR paise, bounded exact reporting, explicitly unavailable oversized selections and missing in-store merchandise coverage remain deliberate Basic limits. No live external money transfer or human business pilot was performed.
