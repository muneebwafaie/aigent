# Availability and owner entry (#22)

Owner-entered phone and walk-in appointments use the same protected service-plus-buffer intervals, opening-anchored start spacing, minimum notice, rolling horizon and atomic admission as website appointments. Manual entry can omit visitor name and phone; website confirmation still requires both. Source is immutable origin information, independent of future payment recording.

Business-wide weekly breaks are local weekday/minute intervals with their saved IANA time zone. Time off is a half-open UTC interval; the owner editor accepts business-local times and displays the saved instants with offsets. These blocks close the entire business, in either scheduling model, for new admission. They do not rewrite or cancel existing commitments. Removing a block restores only time not protected by existing appointments. Notes and owner data never enter public availability responses.

## Concurrent scheduling integration

The shared helper boundary is `convex/lib/appointmentAdmission.ts`. Website creation, owner entry and destination rescheduling must all check this boundary within their insertion/update mutation. Resource admission and exclusion of cancelled rows belong here, including previous-day buffers. Availability reads are advisory; their caller-supplied clock never authorizes creation.

Staff scheduling (#21) is integrated through its existing `resourceStarts` / `freeResource` helpers inside this same boundary. The owner manual editor reads the independently authorized staff list, accepts a selected person or any eligible free person, and works without a published website. Resource/model/name snapshots are saved on admission. Its regression scenarios are:

- With two eligible staff and capacity irrelevant, a business-wide break or time off suppresses both selected-person and any-person starts, including when only the after-buffer overlaps. Exact half-open adjacency is allowed.
- Owner phone/walk-in entry requires an eligible active staff member whose complete protected interval fits staff hours as well as business hours. A foreign-business, inactive, ineligible or out-of-hours staff reference is rejected server-side.
- Manual and website requests for the same person's last protected interval race atomically; only one confirms. A different eligible free person can still confirm. Any-person allocation cannot select an occupied/ineligible person.
- A manual booking retains staff ID/name, service/price/time-zone snapshots and source after staff rename, soft removal, service changes and future payment recording. New blocks do not change those snapshots or release their protection.
- A staff-mode reschedule obeys the same blocks, hours, eligibility, notice and horizon, preserves the original on failure and releases it only when the destination is admitted atomically.
- Switching scheduling models cannot reinterpret outstanding manual or website resource commitments as available time.

The shared helper accepts `businessId`, `serviceId`, optional `staffId`, the time zone, published or preserved service details and the destination instant. Internal destination checks may pass `excludeAppointmentId`. `availableStarts` uses the same resources and business blocks. Rescheduling callers must separately authorize the original record, reject historical model mismatches, retain its original staff ID/name, service/price/duration/buffer/source/confirmation snapshots, and claim the destination plus update the original atomically. Admission returns the live assigned staff name for initial creation; it must not rename a preserved appointment during a move.

`blockedIntervals(ctx, businessId, start, end)` returns only `{ start, end }` intervals for prospective conflict checks. Private notes remain outside this projection. Prospective conflict surfacing and owner resolution belong to #24. Cancellation/rescheduling belong to #23. Attendance and external payments belong to #25. No employee login, POS or online payment provider is selected by this slice.

## Verification

The first owner/storefront journey observed the absent availability editor before implementation, then passed on isolated real Convex (two checks including provider setup, 24.0 seconds). It saves a recurring Monday break and a multi-day time-off interval through the dashboard, verifies protected-buffer boundaries and immediate changes in an already-open storefront in another browser time zone, rejects stale website submissions, reloads the persisted owner editor, removes blocks, and verifies existing commitments still exist. No test clocks or authorization bypasses were added to production.

Block storage is bounded to 200 records per business; each time-off entry can span at most 366 elapsed days and its private note at most 500 characters. Retire old blocks through the owner editor before reaching the limit. Weekly breaks close the entire saved local minute interval, including both occurrences of a repeated hour. Time-off input rejects nonexistent local endpoints and uses the first occurrence of a repeated endpoint, with saved offsets displayed for review.

The manual editor accepts a business-local date and time and records the explicit phone/walk-in source. It uses the published service even when the website itself has not been published. A first/second occurrence selector permits both real instants of a repeated DST hour without interpreting the input in the owner's browser time zone. Supplied phone details must still be valid; omission creates no placeholder customer identity. Website contact validation remains required independently. Manual entries do not automatically create or deliver private links; the existing owner reissue control can explicitly create a link for manual sharing.

The focused owner manual-entry cycle first observed the absent manual-entry region, then passed both checks including provider setup (20.4 seconds). It verified omitted walk-in contact, a phone booking with normalized contact, explicit persisted website/phone/walk-in sources, public slot updates without refresh, mixed manual/website atomic contention, persistence on reload and a phone-width owner dashboard.

On 2026-12-27 the production-mode affected regression run passed **all 16 checks** (five availability/manual workflows, six existing appointment workflows, four staff workflows and Clerk setup):

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- appointments.spec.ts appointment-availability.spec.ts staff-appointments.spec.ts
npm run typecheck
npx tsc --noEmit --project convex/tsconfig.json
```

The run took 4.4 minutes on `152d95e`, including accepted stock, staff, assortment-preparation and pickup-request integration through `c34cdf1`. The optimized build and root/Convex TypeScript checks passed. This is focused verification of affected workflows, not a claim of a new aggregate full-suite run. The staff integration test initially used the wrong existing storefront label; it was corrected to the actual “Choose staff” interface before the passing verification.

The new workflows verify controlled-clock notice/horizon/working-hours/start-spacing bounds; exact break/time-off/buffer boundaries; omitted manual details while website name/phone stay mandatory; invalid supplied contact reserving nothing; manual first/second Sydney repeated-hour instants and rejection of nonexistent New York input; independently authorized owner CRUD and manual admission, foreign business/service/staff references, capacity-mode staff rejection and source spoofing; exact public catalog projection and private block notes; owner staff selection without a published website; manual/website last-person contention, independent staff calendars despite capacity set to one, inactive/ineligible/out-of-hours rejection, snapshots after rename/removal and blocks added over existing commitments. Existing capacity contention, private links, service snapshots, notice/horizon/DST and the actual inquiry-date non-reservation journey all remained green.

The wrapper removed its own fixture `/tmp/aigent-e2e-aBa7ls` and reported no development-identity cleanup failure. Backend/runner process group 758761 and web-server process group 761071 had no remaining processes after completion, checked using PID/PPID/PGID/elapsed/command-name metadata only. No lasting server or deployment was created.

Staff interactions assigned to #22 are implemented and covered. The same-person reschedule and conflict-review scenarios above remain explicit hooks for #23/#24; attendance/payment behavior remains #25. In particular, those integrations must retain immutable source/resource/commercial snapshots and consume the shared admission/block helpers rather than build separate resource rules.

Final integration includes `edda7b6c27aec4b9c7c78a649af8b9568769fa82` (reviewed assortment imports). Its incoming changes add assortment import modules/schema and the corresponding preview-cleanup protection. The scheduling implementation paths match the tested `152d95e`; the combined preview guard retains all order, staff, availability, assortment, catalog, media, customer and form protections. Root and Convex TypeScript checks and `git diff --check` passed again on the merged tree.
