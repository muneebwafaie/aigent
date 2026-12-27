# Deliberate customer history (#29)

In **Customers**, open a customer and use **Associate existing records**. Choose orders, appointments or inquiries, review the saved details and source, then explicitly associate the selected record. Older records remain available through **Load more available records**. The history itself pages separately through **Load more history**. The source link opens the owner's operational panel or the exact inquiry response; source panels have their own pagination.

## Identity and association rules

A customer is a stable business-owned directory ID, not a phone number, email, name, visitor account or import filename. No transaction creates or selects a customer automatically. Even an exact name/phone/email match leaves a record unlinked. This protects people sharing a family contact and people using identical contact details at different businesses. Customer imports retain their separate explicit reviewed identity rules.

One persisted order, appointment or inquiry response can belong to at most one customer at a time. An owner may deliberately reassign it from the named existing customer or unlink it. Reassignment moves its complete recorded history, including existing money entries, to the selected customer. Unlinking removes it from customer spending without deleting the transaction or money. Unnamed walk-ins stay operational and can receive payments, attendance and refunds before they are ever associated; selection does not invent or write a visitor name or contact into their source snapshot.

Each change independently authorizes current active owner membership, the target customer (when present), the actual source record, and any existing association's customer against the business. Inquiry responses additionally check their real parent form. A type/ID mismatch is rejected. A supplied business ID, contact match, reference or request key grants no access.

Association changes use a saved version to reject stale concurrent decisions. Business-scoped request keys persist the exact command and resulting version. Same-key concurrent retries acknowledge one original result. Conflicting payload reuse fails. A late successful retry after reassignment or unlinking returns its old acknowledgement without replaying the old choice. Membership and actual references are still rechecked before that acknowledgement. New competing changes at one version can admit only one decision. Reopen/reload the customer to review a rejected stale choice.

Associations and their immutable change acknowledgements live in additive tables. The module never patches source transactions, commercial/source snapshots, native creation times, receipts, refunds, stock or customer contact fields. No general transaction framework or backfill/matching worker is introduced.

## What history and spending mean

History sorts by the source record's native creation time, newest first; linking a long-existing record today never moves it above newer activity. Appointment schedule changes remain visible in current source details while original creation time stays fixed. Inquiry titles, questions and answers use the saved submission definition, not the current published form. Orders and services retain their saved commercial descriptions and values.

Collected money is the sum of actual immutable external receipts. Refunded money is the sum of actual recorded refunds. Net spending subtracts refunds from collections. Attendance, fulfillment, cancellation, approval, restocking and quoted/current commercial totals are never treated as cash movements. Each entry shows its actual source, current operational status, saved value, remaining uncollected value and separate receipt/refund method, amount and recording time. A website order paid at the shop stays website-sourced. A phone or walk-in appointment stays phone or walk-in sourced.

Uncollected value is a separate category of recorded order/service interest, including requested orders; it is not collected income or a claim that the customer owes an accepted debt. Rejected/cancelled records have no uncollected value. A recorded full receipt removes that value, and refunding does not silently reopen collection. Inquiries are responses rather than sales or bookings.

Lists read pages of at most 20. Spending reads at most the newest 100 associated source records (plus one association to detect truncation). The UI explicitly states whether totals cover all associated records or only the newest 100; older pages remain accessible and are never represented as included in lifetime totals. These are technical query bounds, not Basic subscription allowances. The totals respond to actual later receipt/refund writes, reassignment and unlinking without copying financial balances into association rows.

Recorded coverage includes persisted website merchandise activity and website/phone/walk-in service activity. Unrecorded shop sales and services are unavailable, not zero income. This is a customer's explicitly associated recorded activity, not total business revenue. There is no production auth bypass, provider collection, transfer, automatic message or visitor account.

## Verification

Approved seams: real owner/customer dashboard and published storefront; public application Convex functions for concurrent/reference/access checks, all against isolated local persisted Convex and the approved Clerk development instance. Commands use the shared E2E lock. Evidence and limitations are recorded after execution below.
