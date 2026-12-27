# Staff scheduling (#21)

Scheduling extends the existing service catalog, confirmation/private links and half-open service-plus-after-buffer intervals. A business uses a single model: shared capacity or eligible individual staff. The initial default remains capacity for existing businesses. Saving settings without a model preserves the existing choice.

## Commitments and switching

A switch to the other model is rejected while any confirmed appointment has a protected end after the server clock, including an appointment currently in progress or its after-buffer. Finish or explicitly cancel those commitments using the appointment-management workflow before switching. The switch and admission check run in serializable mutations, so a racing booking cannot create mixed commitments. Expired appointments remain in history with their original model/resource snapshots. Dense scans fail closed.

Bookable staff are business records, not Clerk identities or owner memberships. The owner sets a public display name, weekly hours in the business time zone and eligible service IDs. The current implementation bounds availability scans at 100 active staff and validates at most 100 eligible service references per staff record; these are technical bounds, not commercial tier allowances. Owner lists remain paginated. Removal is soft: the record stops accepting new appointments, while historical resource bindings and confirmed staff-name snapshots remain. Changes to a staff member's name, service eligibility or hours apply prospectively and never release their existing protected intervals.

Business working hours still apply. Staff hours narrow them. Start spacing stays anchored to the business opening time; the full service plus buffer must fit both calendars. An omitted staff preference means any eligible free person; a supplied staff ID must be active, belong to the business and be eligible for this service. Capacity mode rejects staff preferences. Assignment and insertion use the same indexed commitment reads and serializable mutation, protecting one person's calendar under simultaneous selected/any-available requests.

## Verification seam

Use real owner setup, mobile storefront, saved private confirmations and the public operations used by those views against isolated Convex. Admission uses the temporary fixture's controlled clock; no production clock override exists. Concurrency is exercised with separate anonymous clients. Private bearer values are never written into snapshots/traces/failure messages.

## Integration coverage

The verification record and exact cross-ticket coverage handoff are recorded below.

Cross-ticket scenarios to verify once those interfaces are present:

- **#22 availability/manual:** wire optional `staffId` through `appointmentManual.book` (including its `localStartsAt`/DST-occurrence input) into shared admission; owner staff choices must use an owner-authorized list, without requiring a published hostname. Then verify: a phone booking for A blocks A through its buffer while B remains free; a walk-in may omit contact; website contact stays required. Race a selected-person manual booking against any-available website booking for the last eligible person. Weekly breaks and UTC time off block both selected/any admission throughout the protected interval, including starts before a break whose buffer crosses it; exact end adjacency stays available. Foreign staff/service/business references are rejected by manual entry independently of owner membership.
- **#23 changes:** same-service rescheduling retains the original staff binding and commercial snapshots; another eligible person's free calendar cannot mask the original person's busy destination. A failed move keeps the original protected interval and private confirmation. Race two moves/initial bookings for the last interval, check only one succeeds, and ensure cancellation releases only that person's interval. Removed/ineligible staff cannot be silently replaced. Cutoff and owner exception paths still use the shared staff admission rules. Once all active commitments are explicitly cancelled, an explicit model switch may succeed without deleting historical bindings. A historical record from the other model must not be rescheduled into the new model: reject that mismatch rather than silently converting its resource. Preserve the original staff-name snapshot on a same-person move even after a display-name edit.
- **#24 conflicts:** staff-hours reductions, eligibility removal and staff removal must surface affected preserved commitments without rewriting them. Two different staff may have simultaneous bookings even when the unused capacity setting is one; they are not a shared-pool conflict. Shorter new service/buffer settings cannot free an original person's protection. Acknowledging a conflict does not release time; explicit cancellation/rescheduling remains required. Cancelled bookings are excluded from active resource conflicts.

## Verification record

The focused development-mode run passed all five checks (four staff workflows plus Clerk setup) on 2026-12-27 against the real isolated Convex backend. The original red run stopped at the absent scheduling-model selector. The first green run also exercised the explicit label fix for the model/staff selects. It covers owner-created staff and weekly hours on reload, a phone-sized visitor choosing a person and saving/reloading a private confirmation, any-available last-person contention across overlapping starts, eligibility, independent calendars with capacity set to one, buffers/half-open adjacency, server notice and closing protection, renamed/removed staff and shorter future services retaining the original protected interval, both directions of blocked model switches, independent foreign references, revoked owners, and an authenticated outsider whose email was added only as a staff display name remaining unable to use the dashboard. Root and Convex TypeScript checks passed. The wrapper cleaned its test identities, backend and web server; only PID/process-group metadata was used to inspect cleanup.

The production-mode affected regression run also passed **all 11 checks** (six existing appointment workflows, four staff workflows and Clerk setup):

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- appointments.spec.ts staff-appointments.spec.ts
```

This run used branch `94b91af`, including accepted stock integration `d740e5bc87a1da417871c1af6cd12e2cbfd143ad`. The optimized build and both root/Convex TypeScript checks passed on the merged code. Capacity contention, immutable/private links, independent ownership, notice/horizon/DST behavior and the actual inquiry-date non-reservation regression all remained green alongside staff behavior. This is focused verification of affected workflows, following the updated shared validation scope; it is not an aggregate full-suite claim.

The temporary fixture `/tmp/aigent-e2e-dFT57n` was removed. Its backend PID 734832/process group 725394 and web-server process group 735082 were gone after successful wrapper cleanup; no other runner was stopped. The wrapper reported no development test-user cleanup failures.

Tickets #22, #23 and #24 were not present at the final integration tip `d740e5b`. Their shared admission/manual/change/conflict interfaces therefore remain the explicit integration handoff above, including forwarding `serviceId`/`staffId`, confirmed-only and original-excluding resource scans, business blocks, immutable staff names/bindings, model mismatch rejection and the listed staff-specific black-box scenarios. No remaining standalone #21 behavior gap was identified.
