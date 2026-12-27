# Attendance and external appointment money (#25)

Owners record attendance independently of money and original source. Website, phone and walk-in origins never change when a payment is recorded. Manually entered walk-ins may have neither name nor phone. No customer identity is invented for those records.

## Lifecycle contract

Completion and no-show are terminal owner actions, permitted at or after the saved service end according to server time. Until that instant the owner may use the separately authorized cancellation workflow. Terminal marking increments the same change version as cancellation/rescheduling; stale open controls cannot move or cancel a finished record. Repeating the same terminal action is harmless; changing a terminal outcome is outside this slice.

Every non-cancelled record protects its original service and after-buffer interval. Completion/no-show does not release a buffer early, rewrite resource history, or permit a scheduling-model switch while a buffer remains active. Cancelled appointments release protection. Half-open protected-end adjacency still applies. Past history is retained after settings or staff changes.

## Money contract

The minimal Basic workflow records one full external receipt for the saved service price and optionally one full explicit external refund against that receipt. Amounts are safe integer INR paise; priced receipts must be positive and equal the saved price, refunds equal the receipt. Zero-price services need no receipt. Cash, UPI and other describe the external method independently of source or attendance. This does not collect, transfer or return money and never contacts a payment or notification provider. Deposits, partial payments and partial refunds are outside the pilot.

Cancellation does not refund. Attendance does not collect. Refund recording requires a separate owner approval and confirmation that money was returned externally; it leaves attendance unchanged. Recording money after cancellation/attendance can represent delayed bookkeeping. Refunded receipts remain visible as separate collected and refunded amounts, with net and outstanding categories shown separately. An unpaid cancelled appointment has no outstanding service collection; a refunded appointment is not silently reopened for collection.

Private money operations independently require active owner membership in the supplied business and validate that the actual appointment belongs to it. Request keys are scoped to the business across receipt/refund operations. Exact retries return the original entry, including after later lifecycle changes; reuse with another appointment, method, amount, note, receipt or operation is rejected. Different keys cannot double-record the same receipt or refund under contention. Recording timestamps and owner identity come from the server. Immutable entries retain source/service/staff snapshots and their appointment link for later reporting; private notes and financial audit details do not enter public catalog or visitor projections.

## Public owner application interfaces

- `appointmentPayments.recordReceipt({ businessId, appointmentId, requestKey, amountPaise, method, note })` records a full receipt. `method` is `cash|upi|other`. A receipt's immutable ID is returned on creation and every exact retry.
- `appointmentPayments.recordRefund({ businessId, appointmentId, receiptId, requestKey, amountPaise, method, note, ownerApproved })` requires `ownerApproved: true`. A refund references the actual receipt for that appointment, rather than trusting only a supplied business ID.
- `appointmentPayments.ownerView({ businessId, appointmentId })` exposes the separate receipt/refund entries and integer-paise collected, refunded, net, and outstanding amounts to authorized owners. `ownerLedger({ businessId, paginationOpts })` provides chronological persisted entries for later reporting.
- `appointmentAttendance.mark({ businessId, appointmentId, expectedVersion, outcome })` accepts `completed|no-show`, checks the saved service-end instant and version atomically, and changes attendance only. Expected versions use the shared cancellation/rescheduling counter.
- Cancellation and rescheduling use `appointmentChanges` from #23. There is one booking status and one change version; money has its own append-only entries.

The owner UI uses a stable request key for each submission, including connection retries, and keeps an attempted payload fixed until it has an acknowledged outcome. An already-open second owner session cannot double-record the same appointment receipt or refund with another request key. Exact retry authorization is still rechecked; revocation cannot be bypassed by knowing an old key.

Clock advancement in tests changes only the isolated wrapper's temporary clock adapter. The deployed `convex/lib/appointmentClock.ts` continues to return server time. The test helper validates the fixture directory and never introduces a production endpoint, auth bypass, or client-controlled attendance time.

## Scripted booked-to-attended-and-paid outcome

The isolated owner/storefront/private-link journey uses synthetic data, not a real business pilot. A visitor books Precision cut through the published website at 10:00 Asia/Kolkata for ₹450.01. At its saved 10:30 service end, the owner marks it completed while payment remains unpaid, then records the full cash collection. Reloaded owner and private views retain the completed appointment and its original price. Its after-buffer remains protected through 10:40, including against website/manual contenders and a scheduling-model switch. Exact protected-end adjacency and the subsequent model switch succeed.

A later published service price of ₹990.99 does not reprice the appointment or its receipt. The subsequent phone booking uses that new price and an Other external method while attendance stays confirmed. The saved website-booking count remains one through completion, cash recording, receipt retries and the additional phone booking. No money was actually collected or transferred by this synthetic journey; its outcome establishes persisted software behavior, not live customer or pilot evidence.

The anonymous walk-in owner journey records UPI at ₹450.01, then an explicit approved external refund while attendance remains confirmed. It shows collected ₹450.01, refunded ₹450.01 and net ₹0.00 separately. The cancellation journey uses the real #23 owner control and private page: cancellation releases time while leaving its cash receipt paid and unchanged; only the separate approved refund adds money returned. Unpaid cancellation has no receipt, refund or outstanding service collection. Refund and cancellation retries never restore protection or create another collection.

## Verification

The approved seam is the owner dashboard, published storefront, private fragment-link page and the same public application APIs against isolated persisted Convex. Direct calls exercise contention, exact retries, actual reference validation and authorization; no database fabrication or mock persistence is used. Existing `tests/e2e/appointment-clock.ts` changes only the disposable backend adapter, waits for actual synchronization and restores baseline time after each advancing workflow. Production retains its server clock and has no clock-control endpoint.

Focused red/green cycles first observed the missing payment controls, missing refund approval and missing completion control. An exact payment-method label was also corrected after the initial receipt workflow reached it. The receipt, refund, completion/buffer, staff attendance, cancellation/money and authorization workflows subsequently passed their focused development runs.

On 2026-12-27, the affected production run on `027e5fa` (including integration `9c673f7`) passed **33 of 34 checks in 11.7 minutes**, including all five new attendance/money workflows and the optimized Next.js build:

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- appointment-operations.spec.ts appointments.spec.ts appointment-availability.spec.ts staff-appointments.spec.ts
npm run typecheck
npx tsc --noEmit --project convex/tsconfig.json
git diff --check
```

The one failure was the existing staff-preservation UI assertion expecting the former “while confirmed appointments” model-switch message. The backend correctly rejected the attempted switch. The message now describes all protected appointment outcomes, including completed/no-show buffers. Only that assertion was updated at `5d8c924`; application behavior did not change. The affected production recheck then passed **both checks in 23.2 seconds** (Clerk setup and the entire staff-preservation journey), including another optimized build:

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- staff-appointments.spec.ts -g 'staff edits and removal preserve'
```

Root and Convex TypeScript and whitespace checks passed. This is a full affected scheduling selection plus its targeted assertion recheck, not a claim of one uninterrupted 34-check green run or a new full-repository suite.

Coverage includes concurrent same-key receipt/refund replays returning one immutable entry, different-key first-write contention admitting one entry, conflicting method/note/amount/operation/appointment retries, unapproved refunds, non-integer/negative/zero/unsafe amounts, free services, and business-scoped reuse of the same key. Each private query/mutation rejects anonymous, outsider, foreign-business and revoked-owner operations independently, even for known successful keys and an already-completed attendance retry. Actual foreign appointment/receipt references and use of a refund as a receipt are rejected before any replay shortcut. Public catalog and private appointment projections omit money notes, request keys and owner audit details.

The staff workflow rejects both outcomes one second before the saved service end; capacity and staff workflows allow them at the exact end. Both completed and no-show records retain active buffers for selected-person, any-person, manual and website admission and model-switch protection. Stale attendance after rescheduling is rejected. Terminal owner/private cancellation and rescheduling are rejected. Saved service/price/source/staff/policy snapshots, audit timestamps/owner IDs and append-only conflict history survive attendance, money recording, staff rename/soft removal and a later legal model switch. A break overlapping only the remaining buffer stays an active conflict until the exact protected end; acknowledgement never releases it.

Integration includes #23 owner cancellation/rescheduling and shared versioning, #24 policy/conflict history, #32 saved-record analytics and #17 order fulfillment/receipts. Money writes insert only their own ledger entries; attendance patches only status/version/audit fields. Actual source, appointment identity and native creation time remain unchanged. The preview smoke cleanup also refuses appointment money records, alongside its existing guards; that hosted-only operator path is reviewed/typechecked, not invoked or deployed by this task.

Full receipts and full refunds are deliberate Basic limits. Partial payments/refunds, deposits, gateways, live transfers, receipt printing, notification delivery and terminal-attendance corrections remain outside this slice. No remaining implemented-workflow gap or extra manual acceptance gate is identified by the focused checks. A live business pilot and actual external cash/UPI movement have not been performed.


The wrappers removed every owned completed fixture, including the production selection `/tmp/aigent-e2e-bAWFCw` and focused recheck `/tmp/aigent-e2e-Y0aYgr`, without a dedicated-development-identity cleanup error. Production backend/runner group 827525 and Next group 828653 were absent after completion, checked using PID/PPID/PGID/elapsed/command-name metadata only. The final recheck's recorded launcher/runner/Next process IDs were also checked after cleanup. No lasting server, deployment or production resource change was needed.
