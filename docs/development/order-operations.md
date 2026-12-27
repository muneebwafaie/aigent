# Fulfillment and external order receipts (#17)

## Lifecycle and stock boundary

Acceptance, fulfillment and money are independent dimensions of the shared order. A new request starts requested/unfulfilled/unpaid. Only an accepted order can be fulfilled or have an external receipt recorded. An accepted order can remain unfulfilled and unpaid, be fulfilled before collection, or be paid before fulfillment. Payment does not accept, fulfill, release, consume or restock anything. The original website source, submission time and commercial snapshots remain intact.

Fulfillment is an explicit owner confirmation that **every saved line has been handed over**. It transitions unfulfilled → fulfilled once, records the authenticated actor and server timestamp, and consumes all lines in that same serializable mutation. Each line decreases allocated TOTAL and committed quantity by the saved quantity together. Available quantity therefore stays unchanged at handover: sold units cannot become available again. The immutable accepted-sale movement remains; a separate fulfilled-sale movement explains consumption and keeps the actor, order reference, quantity, revision and before/after balances. No partial fulfillment is offered.

Exact fulfillment retries preserve the original result and append no movement. Owner membership, actual order business and every product/variant relationship are checked even on completed retries. Removed or unpublished merchandise retains its stable identities and can still fulfill an existing commitment; current catalog publication is not authority to rewrite a saved order. Competing consumption and owner/import stock updates use the same versioned balances in Convex transactions.

## Minimal receipt model

This slice records one full external receipt per accepted order, in integer INR paise. Cash, UPI and other are payment methods; they never change transaction source. There are no deposits, split/partial payments, online charges or gateway integration. The owner confirms the full outstanding amount actually collected, optionally records a reference and a private note, and sees the permanent recorded receipt and remaining outstanding amount. A fulfilled unpaid order remains outstanding.

Receipt records are append-only. The business, order, immutable source, currency, full amount, method, reference, private note, authenticated actor and server recording time form the audit record. No mutation edits or deletes receipts. A business-scoped operation ID identifies the exact normalized command; identical retries return the original receipt and conflicting reuse is rejected. Concurrent first receipts, including different operation IDs, can create only one receipt for the order. Authorization and real order/product/variant references are checked before retry handling. Owner-only audit details are excluded from private-link projections.

The private link shows acceptance, fulfillment progress, paid/unpaid state, collected and outstanding INR amounts, and the payment method and recording time once paid. It does not authorize owner mutations. The dashboard remains usable on a phone and shows outstanding amounts on each saved order independently of fulfillment.

## Extension boundaries

#18 adds [delivery arrangements and quotes](order-delivery.md): an unresolved delivery quote blocks fulfillment and collection, while agreement preserves the final fee and total before any receipt. Standard fees and agreed quotes cannot be repriced. #19 adds cancellation, returns and refunds through separate authorized, idempotent transitions. It must preserve original fulfillment, sale movements, commercial snapshots and receipts. A refund must not itself restock merchandise; explicit sellable-return restocking needs its own movement. These tickets can extend the shared lifecycle without treating payment as acceptance or stock authority. Recording a receipt means gross collection, not a later net-of-refunds total.

The confirmed-cancellation guard from #19 and delivery-resolution guard from #18 both apply to `orders.fulfill` and `orders.recordReceipt`. Confirmed cancellation also blocks quote offers and agreement, including historical command retries; quote history remains readable. Pending cancellation alone does not confirm cancellation or close otherwise valid operations. Accepted-sale and fulfilled-sale movements describe commitment and subsequent consumption of the same units, rather than two separate merchandise sales.

#25 independently records service money. Both use integer INR paise and the same cash/UPI/other vocabulary; this slice introduces no generalized transaction framework.

## Verification and scripted evaluation

The pre-approved seam is the real published storefront, owner dashboard and private link, with public Convex APIs for deterministic contention/access checks against isolated real Convex and the approved Clerk development instance. Runs use the shared E2E lock. Test results and the complete scripted transaction outcome will be recorded here after execution. This is an application demonstration, not a claim of a human retailer pilot, a real payment transfer, measured owner effort or commercial validation.

The first fulfillment tracer failed root TypeScript checking at the absent public `orders.fulfill` operation. After that vertical slice compiled, extending it with collection failed at the absent `orders.recordReceipt` and receipt audit projection. Both root and Convex TypeScript checks passed after implementation. The browser selections were queued behind other work on the shared lock during these loops; no browser failure is claimed for the compile-time red evidence.

The focused browser entry was consolidated into the affected production selection, which includes that same complete journey. Its own waiting lock command was verified to belong to this checkout and have no child before removal; no suite had started and no progressing test or foreign process was interrupted. Only the affected production selection below supplies browser evidence.

Verified the prepared worktree initially matched the required `cefeb6025049806a80c1b8f723e3a0ff1054689b` integration base. Before either browser selection started, merged integration `512e79c` (#23 appointment cancellation/rescheduling). It fast-forwarded and the local order additions applied cleanly over its glossary/schema additions. Root/Convex TypeScript and whitespace checks passed afterward; existing scheduling, customer, form, media and catalog functionality was retained.

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- orders.spec.ts stock.spec.ts product-import.spec.ts products.spec.ts
npm run typecheck
npx tsc --noEmit --project convex/tsconfig.json
```

The affected production selection completed the optimized Next build and passed **23 of 25 checks in 9.6 minutes**: all six existing order journeys (including the extended direct receipt/fulfillment authorization checks), all eight reviewed import journeys, all five catalog journeys, all three stock journeys and setup. Both new journeys reached the external-method selector and timed out because the wrapped select label included the option text in an exact label lookup. They did not finish collection, and this attempt is not reported as an entirely passing suite or a completed paid journey. The method, reference and note controls now use explicit unique label associations. Only the two affected journeys are rerun afterward; passing unrelated checks are not repeated solely for counts.

The wrapper finished dedicated development-user cleanup. The first production fixture `/tmp/aigent-e2e-9GXR7e` and its recorded flock/npm/wrapper/backend/runner/server PIDs (800595, 809588, 809604, 809653, 809669, 809692, 809816, 809896, 809910, 810097, 810125) were absent afterward. No foreign process or progressing suite was stopped.

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- orders.spec.ts -g 'phone owner fulfills|UPI and other receipts'
```

The focused production retry rebuilt the optimized app and passed setup and the full cash journey (**2 of 3 checks passed in 48.3 seconds**). The remaining receipt/concurrency journey successfully recorded UPI and other receipts, preserved stock through collection, republished edited merchandise with one removed option, and fulfilled the first order through concurrent owner sessions. Its correction-floor probe then targeted that deliberately removed option and received the correct removed-variant guard instead of the expected commitment-floor message. The probe now targets the retained active option; the implementation did not need changing. This attempt is reported separately, rather than as a wholly passing selection. Fixture `/tmp/aigent-e2e-agAt5B` and recorded launcher/runner/worker PIDs (815179, 815410, 815442, 815656, 815683) were absent after cleanup, with no surviving Next server belonging to this checkout.

### Observed complete application journey

The passing mobile application script created order reference `P-n176sh3v13k513wpprkpktbnr98mw29y` through the published storefront: two M/Blue units at 120050 paise and one L/Red unit at 150025 paise, totaling **390125 INR paise (₹3,901.25)**. The owner accepted both lines, then explicitly marked the order fulfilled while it was still unpaid. The private link showed the persisted progress; the owner saw the full outstanding amount. Handover reduced the two allocated totals from 5/5 to 3/4 and commitments from 2/1 to 0/0 together; availability stayed 3/4. Original accepted-sale movements remained alongside one fulfilled-sale movement per line.

The owner then recorded the full cash receipt on the phone dashboard. The observed final projection was `source=website`, `acceptance=accepted`, `fulfillment=fulfilled`, `payment=paid`, `currency=INR`, `totalPaise=390125`, `collectedPaise=390125`, `outstandingPaise=0`, `method=cash`. Exact receipt retries preserved the original receipt; commercial lines, submission time and fulfillment time remained unchanged. The private view reloaded with the same paid/fulfilled result without exposing the private receipt note. The published variant still showed three available units and the owner page fit the phone viewport.

This is a real persisted application request → acceptance → fulfillment → externally-paid-record journey against isolated local Convex, with a scripted declaration of cash receipt. No real cash/UPI transfer or WhatsApp message was made. It is **not** a human retailer pilot, measured owner effort/assistance, repeat usage, or evidence of willingness to pay for a subscription.

Only the corrected remaining journey is rerun:

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- orders.spec.ts -g 'UPI and other receipts'
```

The corrected remaining production journey passed with setup: **2 checks in 32.9 seconds**, including another optimized build. It verifies full UPI and other receipts before fulfillment without any stock/history change; invalid/partial/unsafe money rejection; exact normalized retry results; conflicting operation reuse across amount/method/note/reference/order rejection; competing different-key first receipts yielding exactly one collection; simultaneous same-key first receipts yielding one receipt/result; and denial of collection or fulfillment for pending/rejected requests. Private projections omit owner notes, reference, actor and operation IDs. Concurrent handover consumes each order once across all lines, preserves the other order's commitments, retains sale history and permits completion of a removed published option using its saved identity. The active retained option still rejects a correction below the other order's commitment. Existing accepted/receipt snapshots survive publication changes and retries.

Fixture `/tmp/aigent-e2e-antNhE` and recorded flock/npm/wrapper/backend/runner/server PIDs (816634, 818598, 818613, 818699, 818714, 818743, 818941, 819041, 819063, 819245, 819271) were absent after cleanup. All 25 originally selected behaviors now have passing evidence across the affected selection and focused retries; the initial failed attempts remain reported above.

After this passing run finished, merged integration `229b240` (#32 website analytics). The only conflicts combined additive analytics/receipt CSS and the smoke-cleanup refusal conditions; both protections and all analytics modules, owner routes, collection boundaries and schema indexes were retained. Order fulfillment and receipt mutations continue patching the original order rather than creating conversions or changing source/creation/submission times. The same focused receipt journey now checks three saved requests before/after rejection, collection, fulfillment and their retries; only creating a fourth request increases that total to four, also rendered on the real owner analytics page. That actual changed interaction is selected for post-merge production verification; the earlier passing catalog/import/stock checks are not repeated solely for counts.

The post-#32 production selection passed **both checks in 39.9 seconds**, including another optimized build and the owner analytics page assertion. Command: the final focused command above. Root and Convex TypeScript checks passed after the merge, and the final whitespace check passed. Fixture `/tmp/aigent-e2e-s4gFAm`, recorded flock/wrapper/backend/runner/server PIDs and groups (820306, 820682, 820734, 821005, 821020, 821216, 821243) were absent after successful dedicated development-user cleanup; no Next server from this checkout remained. Latest integration was confirmed merged before handoff.

No observed #17 behavior gap remains. Delivery approval/quotes (#18), cancellation/returns/refunds (#19), real external transfers and human pilot evaluation remain the explicitly documented boundaries. No production authentication, hosting/deployment, DNS, live messaging, gateway/provider setup, push, PR or issue mutation was performed. The hosted smoke-cleanup guard was preserved but never invoked.

#19 implements the confirmed-cancellation gates in `orders.accept`, `reject`, `fulfill` and `recordReceipt`, preserving their original history. Its per-line return/disposition, receipt-backed multiple-refund and selective sellable-restock model is documented in [order adjustments](order-adjustments.md). Gross collected receipts remain permanent; refunded and net collected amounts are projected independently.
