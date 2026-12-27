# Deliberate customer history (#29)

In **Customers**, open a customer and use **Associate existing records**. Choose orders, appointments or inquiries, review the saved details and source, then explicitly associate the selected record. Older records remain available through **Load more available records**. The history itself pages separately through **Load more history**. The source link opens the exact owner order or inquiry response, or the appointment operational panel; source panels have their own pagination.

## Identity and association rules

A customer is a stable business-owned directory ID, not a phone number, email, name, visitor account or import filename. No transaction creates or selects a customer automatically. Even an exact name/phone/email match leaves a record unlinked. This protects people sharing a family contact and people using identical contact details at different businesses. Customer imports retain their separate explicit reviewed identity rules.

One persisted order, appointment or inquiry response can belong to at most one customer at a time. An owner may deliberately reassign it from the named existing customer or unlink it. Reassignment moves its complete recorded history, including existing money entries, to the selected customer. Unlinking removes it from customer spending without deleting the transaction or money. Unnamed walk-ins stay operational and can receive payments, attendance and refunds before they are ever associated; selection does not invent or write a visitor name or contact into their source snapshot.

Each change independently authorizes current active owner membership, the target customer (when present), the actual source record, and any existing association's customer against the business. Inquiry responses additionally check their real parent form. A type/ID mismatch is rejected. A supplied business ID, contact match, reference or request key grants no access.

Association changes use a saved version to reject stale concurrent decisions. Business-scoped request keys persist the exact command and resulting version. Same-key concurrent retries acknowledge one original result. Conflicting payload reuse fails. A late successful retry after reassignment or unlinking returns its old acknowledgement without replaying the old choice. Membership and actual references are still rechecked before that acknowledgement. New competing changes at one version can admit only one decision. Reopen/reload the customer to review a rejected stale choice.

Associations and their immutable change acknowledgements live in additive tables. The module never patches source transactions, commercial/source snapshots, native creation times, receipts, refunds, stock or customer contact fields. No general transaction framework or backfill/matching worker is introduced.

## What history and spending mean

History sorts by the source record's native creation time, newest first; linking a long-existing record today never moves it above newer activity. Appointment schedule changes remain visible in current source details while original creation time stays fixed. Inquiry titles, questions and answers use the saved submission definition, not the current published form. Orders and services retain their saved commercial descriptions and values.

Collected money is the sum of actual immutable external receipts. Refunded money is the sum of actual recorded refunds. Net spending subtracts refunds from collections. Attendance, fulfillment, cancellation, approval, restocking and quoted/current commercial totals are never treated as cash movements. Each entry shows its actual source, current operational status, saved value, remaining uncollected value and separate receipt/refund method, amount and recording time. A website order paid at the shop stays website-sourced. A phone or walk-in appointment stays phone or walk-in sourced.

Uncollected value is a separate category of recorded order/service interest, including requested orders; it is not collected income or a claim that the customer owes an accepted debt. Rejected/cancelled records have no uncollected value. A recorded full receipt removes that value, and refunding does not silently reopen collection. Inquiries are responses rather than sales or bookings. Delivery requests without a resolved fee show an explicitly provisional amount and contribute no uncollected value. The spending summary counts these provisional records separately within the same newest-100 coverage. Standard fees and explicitly agreed exceptional quotes use their saved final totals; quote resolution never changes the source creation time or association. See [delivery](order-delivery.md) for reconciliation evidence.

Order entries include actual per-line return/disposition quantities and the latest 20 refund entries; a flag identifies omitted older refunds, which remain available in the exact owner order’s paginated ledger. All-refund amounts use the atomically maintained aggregate, including legacy records. Lists read pages of at most 20 with an explicit byte budget. Spending reads at most the newest 100 associated source records (plus one association to detect truncation), sequentially enforcing a 1 MB source budget and safe-integer sums. Oversized selections expose unavailable amounts rather than partial totals. The UI explicitly states whether totals cover all associated records or only the newest 100; older pages remain accessible and are never represented as included in lifetime totals. These are technical query bounds, not Basic subscription allowances. The totals respond to actual later receipt/refund writes, reassignment and unlinking without copying financial balances into association rows.

Recorded coverage includes persisted website merchandise activity and website/phone/walk-in service activity. Unrecorded shop sales and services are unavailable, not zero income. This is a customer's explicitly associated recorded activity, not total business revenue. There is no production auth bypass, provider collection, transfer, automatic message or visitor account.

## Verification

Approved seams: real owner/customer dashboard and published storefront; public application Convex functions for concurrent/reference/access checks, all against isolated local persisted Convex and the approved Clerk development instance. Commands use the shared E2E lock. Evidence and limitations are recorded after execution below.

Prepared branch ancestry was verified at required integration `0ea6297b10e8706cdf2473e643d15180f299175a`. The initial tracer failed root TypeScript checking at the absent public `customerHistory.list` interface before implementation. Extending the cross-channel slice separately failed at the absent order/inquiry ID and candidate-type support, then both root and Convex TypeScript passed. These are compile-time red observations, not claimed browser failures for missing controls.

The first serialized development run passed setup and the entire explicit unnamed-walk-in → UPI receipt → separately approved cash refund journey (2 of 3 checks passed, 2.8 minutes overall). The cross-channel storefront journey timed out because its script clicked the disabled Add to cart control without choosing the product variant. The script now explicitly selects M/Blue. The implementation did not need changing for that test-script error. Fixture `/tmp/aigent-e2e-g0J4XU` and its recorded backend/runner/Next PIDs (842978, 843627, 843644, 843659, 843671) were absent after wrapper cleanup; no progressing foreign suite was interrupted.

After that run completed, merged integration `05b8661` (actual #19 order cancellation/return/refund ledger) as local merge `454e88c`. The single schema import conflict retained both additive customer associations and the actual order refund schema. No source money/lifecycle modules were replaced. The cross-channel journey now verifies the actual owner return approval → refund approval → external refund recording workflow, with gross/refunded/net projections and immutable source records. No fake refund table, invented status fixture or dependency wait is used.

The focused post-merge development run reached a real recorded order refund and failed history as intended before ledger integration: gross collection was ₹1,200.50, while history still incorrectly showed refunded ₹0.00/net ₹1,200.50. Setup passed and the single journey failed in 40.4 seconds overall. The history projection now reads actual `orderRefunds`, independently checks its business/order/original-receipt/source/currency relationship, and subtracts the recorded refund. Refund approval and return approval still cause no subtraction. Confirmed order cancellation also removes uncollected value without rewriting collections or fulfillment.

The affected optimized selection includes the six new history/access workflows and the existing customer directory/import regressions. It does not rerun unrelated finance, stock or scheduling suites solely for counts:

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- customer-history.spec.ts customer-history-access.spec.ts customers.spec.ts customer-import.spec.ts
npm run typecheck
npx tsc --noEmit --project convex/tsconfig.json
git diff --check
```

## Public owner application interfaces

- `customerHistory.candidates({ businessId, customerId, kind, paginationOpts })`: inspect real persisted records of `order|appointment|inquiry`, with their present explicit customer and association version. It includes unlinked and already-linked records; no contact similarity is an identity decision.
- `customerHistory.change({ businessId, customerId, kind, recordId, expectedVersion, requestKey })`: associate/reassign to the selected customer, or unlink with `customerId: null`. The result is the committed association version. Exact replay returns that old acknowledgement and does not promise that a later owner's decision is still unchanged; reactive reads supply current state.
- `customerHistory.list({ businessId, customerId, paginationOpts })`: page the current customer's actual associated source records in original creation order, with live operational and immutable money projections.
- `customerHistory.spending({ businessId, customerId })`: separate integer INR paise collections, refunds, net and uncollected value, plus `complete` to distinguish all-associated coverage from the newest-100 bound.

No anonymous read or mutation is exported. History projections omit source bearer digests, submission signatures, request keys and finance actor/private-note fields. Customer import revisions are unchanged by association changes because no directory contact fields are written. Existing directory edits still invalidate outstanding import previews normally.

### Scripted service outcome

The optimized owner journey explicitly selected an unnamed/unlinked walk-in for a ₹450.01 saved service. It recorded a full external UPI receipt, then a separately approved full external cash refund. History showed collected ₹450.01, refunded ₹450.01 and net ₹0.00 while retaining walk-in source. Republishing that service at ₹990.99 did not reprice the existing record or money. Completion at its saved service end appeared as completed in history with unchanged original creation time. Reassignment moved its gross/refund totals to the deliberately selected second person sharing the same contact; unlinking removed those totals from customer history while the actual immutable money view remained exactly unchanged.

This is a persisted synthetic application demonstration against isolated development data. It is not an actual external transfer, live business pilot, measured owner effort or evidence of subscription willingness to pay.

The affected optimized selection completed **23 of 24 checks in 6.5 minutes**. All three money/source history journeys, concurrent reassignment/retry and 101-record pagination journeys, all eight import regressions and all nine directory regressions passed. The one access journey failed during its test setup when it attempted to sign the outsider into owner B's already-authenticated browser context. Earlier real-reference assertions in that journey had passed, but anonymous/outsider/revoked-history checks were not completed in this attempt. The outsider now has a separate browser context. No production behavior was changed for this fixture correction, and only that entire affected journey is reselected:

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- customer-history-access.spec.ts -g 'identical contacts'
```

The 24-check fixture `/tmp/aigent-e2e-mFwu7J` and recorded wrapper/backend/runner/Next PIDs (850587, 850637, 850908, 850922, 850938, 851295) were absent after cleanup. Rechecked latest integration `05b8661` after the progressing selection completed; `git merge integration/basic-tier-pilot --no-edit` reported already up to date. The preview smoke cleanup additionally refuses association rows or their persisted change acknowledgements; that hosted-only operator path was reviewed and typechecked, never invoked or deployed.

The corrected focused optimized recheck passed **both checks in 38.5 seconds**, including setup and the complete independent authorization/reference journey (26.2 seconds). It rebuilt the optimized app and completed anonymous, unrelated signed-in, foreign-business and revoked-owner denial for every history query and association change, including known-successful request-key retries and unlinking. Revocation removed the open history, and mismatched customer routes exposed no foreign person. Real same-contact A/B records remained separate. All **24 distinct selected checks** now have passing optimized evidence across the 23/24 selection and this 2/2 recheck; this is not a claim of a second uninterrupted full selection or a full-repository suite.

The final focused fixture `/tmp/aigent-e2e-uvtkmV` and recorded wrapper/backend/runner/build/server process IDs were absent after successful development-identity cleanup. No lasting Next server from this checkout remained. Root TypeScript, Convex TypeScript and whitespace checks passed, and latest integration was checked again before the final commit.

No remaining observed gap exists in the implemented owner workflows. Totals intentionally cover at most the newest 100 associated source records and disclose that limit; paginated older history remains available. That candidate retained the then-current full-receipt/full-refund source behavior; order refunds now support actual partial and repeated outflows as described in [whole-branch review implementation](whole-branch-review.md). Appointment money retains its independent full-receipt/refund workflow. The hosted cleanup guard was only reviewed/typechecked. No production auth/configuration, external payment or messaging, deployment, DNS, push, PR or GitHub issue/comment mutation was performed.
