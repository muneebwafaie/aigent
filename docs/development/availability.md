# Availability and owner entry (#22)

Owner-entered phone and walk-in appointments use the same protected service-plus-buffer intervals, opening-anchored start spacing, minimum notice, rolling horizon and atomic admission as website appointments. Manual entry can omit visitor name and phone; website confirmation still requires both. Source is immutable origin information, independent of future payment recording.

Business-wide weekly breaks are local weekday/minute intervals with their saved IANA time zone. Time off is a half-open UTC interval; the owner editor accepts business-local times and displays the saved instants with offsets. These blocks close the entire business, in either scheduling model, for new admission. They do not rewrite or cancel existing commitments. Removing a block restores only time not protected by existing appointments. Notes and owner data never enter public availability responses.

## Concurrent scheduling integration

The shared helper boundary is `convex/lib/appointmentAdmission.ts`. Website creation, owner entry and destination rescheduling must all check this boundary within their insertion/update mutation. Resource admission and exclusion of cancelled rows belong here, including previous-day buffers. Availability reads are advisory; their caller-supplied clock never authorizes creation.

If staff scheduling lands later, verify these exact journeys against its actual model:

- With two eligible staff and capacity irrelevant, a business-wide break or time off suppresses both selected-person and any-person starts, including when only the after-buffer overlaps. Exact half-open adjacency is allowed.
- Owner phone/walk-in entry requires an eligible active staff member whose complete protected interval fits staff hours as well as business hours. A foreign-business, inactive, ineligible or out-of-hours staff reference is rejected server-side.
- Manual and website requests for the same person's last protected interval race atomically; only one confirms. A different eligible free person can still confirm. Any-person allocation cannot select an occupied/ineligible person.
- A manual booking retains staff ID/name, service/price/time-zone snapshots and source after staff rename, soft removal, service changes and future payment recording. New blocks do not change those snapshots or release their protection.
- A staff-mode reschedule obeys the same blocks, hours, eligibility, notice and horizon, preserves the original on failure and releases it only when the destination is admitted atomically.
- Switching scheduling models cannot reinterpret outstanding manual or website resource commitments as available time.

Prospective conflict surfacing and owner resolution belong to #24. Cancellation/rescheduling belong to #23. Attendance and external payments belong to #25. No employee login, POS or online payment provider is selected by this slice.

## Verification

The first owner/storefront journey observed the absent availability editor before implementation, then passed on isolated real Convex (two checks including provider setup, 24.0 seconds). It saves a recurring Monday break and a multi-day time-off interval through the dashboard, verifies protected-buffer boundaries and immediate changes in an already-open storefront in another browser time zone, rejects stale website submissions, reloads the persisted owner editor, removes blocks, and verifies existing commitments still exist. No test clocks or authorization bypasses were added to production.

Block storage is bounded to 200 records per business; each time-off entry can span at most 366 elapsed days and its private note at most 500 characters. Retire old blocks through the owner editor before reaching the limit. Weekly breaks close the entire saved local minute interval, including both occurrences of a repeated hour. Time-off input rejects nonexistent local endpoints and uses the first occurrence of a repeated endpoint, with saved offsets displayed for review.

The manual editor accepts a business-local date and time and records the explicit phone/walk-in source. It uses the published service even when the website itself has not been published. A first/second occurrence selector permits both real instants of a repeated DST hour without interpreting the input in the owner's browser time zone. Supplied phone details must still be valid; omission creates no placeholder customer identity. Website contact validation remains required independently. Manual entries do not automatically create or deliver private links; the existing owner reissue control can explicitly create a link for manual sharing.
