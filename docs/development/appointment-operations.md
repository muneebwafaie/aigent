# Attendance and external appointment money (#25)

Owners record attendance independently of money and original source. Website, phone and walk-in origins never change when a payment is recorded. Manually entered walk-ins may have neither name nor phone. No customer identity is invented for those records.

## Lifecycle contract

Completion and no-show are terminal owner actions, permitted at or after the saved service end according to server time. Until that instant the owner may use the separately authorized cancellation workflow. Terminal marking increments the same change version as cancellation/rescheduling; stale open controls cannot move or cancel a finished record. Repeating the same terminal action is harmless; changing a terminal outcome is outside this slice.

Every non-cancelled record protects its original service and after-buffer interval. Completion/no-show does not release a buffer early, rewrite resource history, or permit a scheduling-model switch while a buffer remains active. Cancelled appointments release protection. Half-open protected-end adjacency still applies. Past history is retained after settings or staff changes.

## Money contract

The minimal Basic workflow records one full external receipt for the saved service price and optionally one full explicit external refund against that receipt. Amounts are safe integer INR paise; priced receipts must be positive and equal the saved price, refunds equal the receipt. Zero-price services need no receipt. Cash, UPI and other describe the external method independently of source or attendance. This does not collect, transfer or return money and never contacts a payment or notification provider. Deposits, partial payments and partial refunds are outside the pilot.

Cancellation does not refund. Attendance does not collect. Refund recording requires a separate owner approval and confirmation that money was returned externally; it leaves attendance unchanged. Recording money after cancellation/attendance can represent delayed bookkeeping. Refunded receipts remain visible as separate collected and refunded amounts, with net and outstanding categories shown separately. An unpaid cancelled appointment has no outstanding service collection; a refunded appointment is not silently reopened for collection.

Private money operations independently require active owner membership in the supplied business and validate that the actual appointment belongs to it. Request keys are scoped to the business across receipt/refund operations. Exact retries return the original entry, including after later lifecycle changes; reuse with another appointment, method, amount, note, receipt or operation is rejected. Different keys cannot double-record the same receipt or refund under contention. Recording timestamps and owner identity come from the server. Immutable entries retain source/service/staff snapshots and their appointment link for later reporting; private notes and financial audit details do not enter public catalog or visitor projections.

## Verification

Evidence will be recorded after the isolated black-box owner/storefront/private-link runs. Scripted journeys demonstrate software behavior only and are not real-business pilot evidence.

## Public owner application interfaces

- `appointmentPayments.recordReceipt({ businessId, appointmentId, requestKey, amountPaise, method, note })` records a full receipt. `method` is `cash|upi|other`. A receipt's immutable ID is returned on creation and every exact retry.
- `appointmentPayments.recordRefund({ businessId, appointmentId, receiptId, requestKey, amountPaise, method, note, ownerApproved })` requires `ownerApproved: true`. A refund references the actual receipt for that appointment, rather than trusting only a supplied business ID.
- `appointmentPayments.ownerView({ businessId, appointmentId })` exposes the separate receipt/refund entries and integer-paise collected, refunded, net, and outstanding amounts to authorized owners. `ownerLedger({ businessId, paginationOpts })` provides chronological persisted entries for later reporting.
- `appointmentAttendance.mark({ businessId, appointmentId, expectedVersion, outcome })` accepts `completed|no-show`, checks the saved service-end instant and version atomically, and changes attendance only. Expected versions use the shared cancellation/rescheduling counter.
- Cancellation and rescheduling use `appointmentChanges` from #23. There is one booking status and one change version; money has its own append-only entries.

The owner UI uses a stable request key for each submission, including connection retries, and keeps an attempted payload fixed until it has an acknowledged outcome. An already-open second owner session cannot double-record the same appointment receipt or refund with another request key. Exact retry authorization is still rechecked; revocation cannot be bypassed by knowing an old key.

Clock advancement in tests changes only the isolated wrapper's temporary clock adapter. The deployed `convex/lib/appointmentClock.ts` continues to return server time. The test helper validates the fixture directory and never introduces a production endpoint, auth bypass, or client-controlled attendance time.
