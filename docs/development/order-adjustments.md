# Order cancellation, returns and external refunds (#19)

The confirmed test seam is the real storefront, private management link and owner dashboard against isolated Convex, with the existing public Convex operations for deterministic contention and authorization checks. No new approval is required for that seam.

## Pilot scope and lifecycle

Cancellation is a separate dimension from original acceptance, fulfillment and gross collection. A private bearer link permits viewing its own order and submitting one cancellation request with a reason. It never approves cancellation, returns, refunds or restocking. An owner resolves that request with a shopper-visible explanation. A declined request remains visible; further negotiation requires contacting the retailer rather than a shopper returns portal. A confirmed cancellation is terminal for acceptance, rejection, fulfillment, collection and delivery changes. Original commercial snapshots, source, submission time, acceptance and fulfillment history remain intact.

A pending request claims no units, so confirming its cancellation writes no stock. Accepted unfulfilled cancellation releases each saved line's commitments in the same transaction as the decision, without increasing allocated TOTAL. Available quantity rises by the released quantity. Fulfilled units already consumed TOTAL and commitments together: cancellation after fulfillment releases nothing. Only a distinct owner action for sellable returned merchandise can add allocation back.

The minimal return model covers the entire fulfilled order once. The owner approves the full merchandise return, then separately explicitly confirms all returned units are sellable and restocks the saved lines once. Approval alone changes no stock. Unsellable merchandise must never use that action. Partial or repeated returns/restocks are outside this pilot slice. Retained product/variant identities allow restocking previously fulfilled merchandise even after catalog removal; the removed variant stays hidden publicly until the owner explicitly republishes it. Generic owner/import stock APIs do not accept the order-bound cancellation/return movement reasons.

The minimal refund model covers one full original external receipt, once. Only the owner can approve a refund, for a confirmed cancellation or an approved full return. Approval and recording money actually returned outside the platform are separate actions. A refund cannot exceed or lack its permanent receipt; recording preserves that receipt and the original paid status as gross collection history. Net collection and refunded amounts are separate projections. No gateway request or actual transfer occurs. Refund approval and external recording never release commitments or restock units.

All owner actions independently check active membership, the actual order's business, and every saved product/variant relationship before handling retries. Each owner command has a business-scoped operation key within its operation kind, bound to its normalized complete command; exact retries return the original result and changed reuse fails. All-line stock changes and lifecycle transitions execute in one serializable mutation. Cancellation, fulfillment and collection share the order read/write boundary, so concurrent actions serialize rather than silently consuming released units or collecting against a confirmed cancellation. A receipt recorded before cancellation remains permanent and needs separately approved external refund handling.

## Audit and financial projection

Cancellation request fields and the one owner decision are retained on the order; there is no update/delete/reopen decision API. The full return approval and separate restock record likewise retain reason/note, authenticated actor, server time and exact-command key. All prior accepted-sale and fulfilled-sale movements remain in history. These are separate movements describing commitment, consumption, release or return, not repeated sales.

Refund approval retains the original receipt ID, approved full INR amount, reason, actor, time and retry key. `orderRefunds` is an append-only ledger with business/order/receipt IDs, original source and currency, amount, actual external method, reference/private note, recording actor/time/key and approval audit. There is at most one full refund per order/receipt; serializable indexed lookups enforce that for concurrent first writes with identical or different keys. The business/time index and owner-only paginated `orderAdjustments.refundHistory` support later financial reporting without deriving money movement from order statuses.

Private links expose only status, shopper-visible cancellation reasons/resolution, original commercial details, gross collected/outstanding amounts, refunded/net amounts and public method/recorded-time summaries. They exclude private return/refund notes, receipt/refund record IDs, approval actors, operation IDs, token hashes and submission signatures. Owner list/audit projections and the existing full receipt display retain those private details under independent backend authorization. No tokens are placed in logs, request URLs, analytics or failure artifacts.

The first cancellation request is its own idempotency boundary: exact normalized reason retries return the original request time, including after resolution; a changed reason is rejected. Owner link revocation/reissue is checked before every request/retry. A confirmed cancellation blocks the existing sale actions even for their previously completed keys; owners can still view original audit history and issue independently approved returns/refunds. Cancelled accepted orders show zero outstanding rather than proposing another collection.

## Verification evidence

The prepared checkout matched integration `9c673f7b1bcc2284191bf8d542837815a2019542`. Applied the installed repository TDD skill at the pre-approved application seam. The initial environment attempt could not start Next because Turbopack rejected the shared node_modules symlink outside this checkout; that attempt timed out before executing tests and is not behavior-red evidence. Its fixture `/tmp/aigent-e2e-TfV8Cy` and recorded backend/runner/Next PIDs (824211, 824460, 824505, 824517) were absent after wrapper cleanup. Installed dependencies locally with `npm ci` and preserved the lockfile.

The cancellation tracer then failed root TypeScript checking at the absent public `orderAdjustments.resolveCancellation` and cancellation audit projection. Return and refund extensions separately failed at their absent public operations/audit projections before implementation. Both root and Convex checks passed after each completed slice.

```sh
flock /tmp/aigent-local-e2e.lock npm run test:e2e -- orders.spec.ts -g 'private cancellation request'
```

The first browser tracer passed **2 checks including setup in 34.2 seconds**. It saved two units through the real phone storefront, accepted the order, requested cancellation through its private link, and confirmed it on the phone owner dashboard. Requesting changed no stock. Confirmation kept TOTAL at five, released commitments from two to zero, restored available units from three to five at revision three, and disabled collection/fulfillment. Exact decision retries preserved the release, original commercial details/source/submission time remained, and saved-order analytics still counted one. Fixture `/tmp/aigent-e2e-IpFqBA` and recorded backend/runner/Next PIDs (826946, 827290, 827317, 827329) were absent after successful wrapper cleanup.

Production return/refund and affected regression evidence will be recorded after the shared-lock selections complete. No progressing suite is cancelled and no duplicate broad run is queued.

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- orders.spec.ts -g 'owner approves a full merchandise return'
```

The optimized production build and full merchandise return/refund journey passed **2 checks including setup in 35.2 seconds**. The owner fulfilled two M/Blue and one L/Red units totaling **390125 INR paise (₹3,901.25)**, with a permanent UPI receipt. After later catalog edits removed one option and changed the remaining option/price, the original sale details and stable IDs remained. Full return approval changed no quantities. Full refund approval and external UPI refund recording left the consumed allocations at 3/4 and commitments at zero, preserving the original receipt and gross paid status. Gross collected remained 390125, refunded became 390125 and net collected became zero. Only explicit sellable restocking raised TOTAL to 5/5, adding one `sellable_return` movement per line alongside original accepted/fulfilled movements. Exact concurrent retries and changed-command/new-key repeat rejection preserved those balances. The phone owner page fit its viewport and the private view showed refunded/returned status without owner notes or operation keys.

Fixture `/tmp/aigent-e2e-p2gJvb` and recorded backend/runner/build/Next/worker PIDs (834358, 834599, 834628, 834714, 834713, 834729, 834738, 834761, 834803, 834820, 834833) were absent after successful wrapper cleanup. This is scripted persisted application evidence, not a real UPI transfer or a human retailer pilot.

The first remaining-regression invocation used unsupported Playwright `--invert`; it was rejected at CLI parsing before tests/build started. Fixture `/tmp/aigent-e2e-L2bwsL` and recorded backend/runner PIDs (836502, 836724) were absent after wrapper cleanup. The corrected selection uses `--grep-invert` to exclude the already-passing return/refund journey; this attempt is not counted as passing behavior evidence.

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- orders.spec.ts stock.spec.ts --grep-invert 'owner approves a full merchandise return'
```

The optimized production build and **all 14 remaining affected checks passed in 3.7 minutes**, including setup, ten order journeys and all three stock journeys. Together with the separate two-check production return/refund selection, all 15 distinct selected checks have passing production evidence; the return journey was excluded from this second run to avoid repeating it solely for counts. This is an affected-workflow selection, not a claim that the entire repository suite was rerun.

New contention coverage passed for simultaneous identical private cancellation requests and owner decisions; pending cancellation with zero stock changes; declined cancellation preserving accepted claims; acceptance/rejection/fulfillment/collection blocked after confirmation; accepted-but-never-handed-over return/restock rejection; cancellation racing with collection; cancellation racing with all-line fulfillment; fulfilled cancellation preserving other orders' commitments and original sale/receipt details; missing receipt/approval, partial/over/unsafe refund money, foreign receipt and conflicting command rejection; competing different-key first refunds yielding one record; simultaneous same-key first refunds yielding one result; and simultaneous first full-return approval/restock commands yielding one movement per line. Gross/refunded/net values and the owner financial ledger reflect actual cash records; requests, decisions, approvals and restocking do not increase saved-order analytics.

The expanded existing access journey passed anonymous/outsider/A/B/foreign-record denial for every new owner operation and ledger query, including completed-command retries after membership revocation. Private wrong-record/wrong-business/invalid/revoked/reissued bearer actions and owner-only audit redaction passed. Existing cash/UPI/other receipts, immutable catalog snapshots, removed stable variant handling, atomic acceptance, reviewed-import commitment floors and stock history/contention all passed.

Fixture `/tmp/aigent-e2e-nlazk8` and recorded backend/runner/build/Next/worker PIDs (836806, 837031, 837061, 837140, 837139, 837155, 837156, 837187, 837188, 837237, 837250, 837263) were absent after successful wrapper cleanup. No foreign process or progressing suite was stopped.

After the progressing selection completed, merged latest integration `0ea6297` (#25 appointment attendance/external money). The only conflict was the smoke-cleanup refusal condition; it now preserves both `orderRefunds` and `appointmentMoney` protections, and the cleanup operation was not invoked. Both money schemas, glossary additions and generated API entries were retained. No order lifecycle, stock helper or order UI behavior changed in that merge. Post-merge root TypeScript, Convex TypeScript and whitespace checks passed. The previously passing order/stock selection is retained as evidence; an unrelated appointment suite is not repeated solely to increase the count.

```sh
npm run typecheck
npx tsc --noEmit --project convex/tsconfig.json
git diff --check
```

No remaining behavior gap is identified within #19's documented full-order model. #18 is still independent at this handoff: whichever slice merges second must also guard its actual `delivery.offerQuote` and `delivery.agree` before retry branches with `assertOrderNotCancelled`, hide new quote/agreement controls on confirmed cancellation, preserve readable quote/agreement history, and test actual cancellation/quote/receipt races alongside both `assertDeliveryResolved` and cancellation gates. No delivery state was fabricated here. The concrete order refund ledger contract was relayed to the parent for #29; customer-association/history spending must derive gross from actual receipts and refunded from actual refund records, with #29 owning the combined workflow test if it lands after #19.

All evidence uses isolated local Convex and dedicated users in the already-approved Clerk development instance. No live payment/refund/message, new hosted resource, deployment, production auth configuration, push, PR or GitHub mutation was performed. This is a scripted application evaluation, not measured retailer effort, repeat usage, real money transfer or commercial pilot validation.
