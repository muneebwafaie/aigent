# Prospective appointment changes (#24)

Configuration changes apply to future admission. A confirmed appointment keeps its commercial details, UTC service/protected interval and resource assignment. A review acknowledgement records an owner's decision to honor those commitments; it never changes an appointment or makes its time available.

## Review rules

The owner sees differences against the currently published service and current business settings. Saving a service draft alone creates no difference. Changed effective duration, after-buffer, price, service details or business time zone are review items. They describe divergence from the saved booking, not permission to change its duration, price or time. Withdrawn services keep their existing bookings and produce a review item.

A preserved interval extending outside current working hours or overlapping more simultaneous preserved commitments than the current capacity is an active resource conflict. Hours use the current business time zone and the whole original protected interval; new start spacing, notice and horizon constrain admission only and do not make already confirmed bookings invalid. Capacity counts mixed service lengths and buffers throughout each half-open interval, with departures before arrivals at equal instants. An acknowledgement leaves resource conflicts visible and leaves admission blocked by the preserved intervals.

Owners review each affected appointment, enter a reason, explicitly choose to keep its full commitment and acknowledge the current differences. Review history records the authenticated owner, server time, exact differences and note. A stale review cannot acknowledge changed conditions. If the owner needs another time or cancellation, use the appointment change controls; acknowledgement is not that operation. Restoring suitable configuration or deliberately changing/cancelling an appointment removes the corresponding active conflict on recomputation, while review history remains.

## Snapshot compatibility

New bookings retain the admission policy (capacity/model, time zone, working hours, defaults, spacing, notice and horizon) alongside existing immutable service/price/interval snapshots. The policy is diagnostic context; current availability still counts the actual saved protected interval. Older appointments without that optional policy remain protected and reviewable. Missing historical hours are shown as unavailable rather than inferred from today's settings.

## Verification seam

The approved seam is the real owner dashboard, published storefront and private links on an isolated Convex backend with the temporary fixture's controlled clock. Public application API calls cover stale/concurrent review and foreign-reference authorization. No database inspection or mock persistence is used.

## Concurrent scheduling integration

The shared admission helper introduced by #22 must populate the policy for website and manual phone/walk-in bookings in the same transaction as resource admission. A same-service reschedule from #23 preserves the saved commercial and resource details, checks the complete saved duration/buffer at the destination and excludes only the original appointment during destination admission. Cancelling clears active resource conflicts and never deletes review history.

For #21 integration, verify that deactivating a booked staff member, removing service eligibility or shortening staff hours creates an owner-visible resource conflict without changing the appointment's saved staff ID/name or protected end. Other staff cannot absorb that commitment implicitly. A new booking still requires an active eligible staff member with free time; re-enabling the booked member or restoring their eligibility/hours clears the matching conflict. Staff resource conflicts use the original staff assignment, while business-wide hours/blocks also apply. Model switches remain forbidden while future confirmed commitments exist. Add real owner/storefront/private-link coverage after staff is available; never manufacture staff records solely for a test.

## Check evidence

The first focused red run reached the real saved service draft and original booking, then failed because the owner record did not expose a configuration-review state (`No current configuration differences.`). The setup passed and the journey failed at that missing UI, rather than at fixture provisioning or authentication.

Integration instructions for the sibling slices: `appointmentConflicts` currently reuses the existing exported `settingsFor` and `commitments` helpers from `appointments`. When #22 moves them to `lib/appointmentAdmission`, update this import to that single boundary; do not keep a second commitment scan. Return `bookingPolicy(settings, timeZone)` from shared `admitAppointment`, then remove the website-only construction from `reserve` so manual and website inserts receive the same diagnostic snapshot. Use #22's `blockedIntervals(ctx, businessId, start, end)` to surface overlapping breaks/time off as resource conflicts, including them in the stale-review key without exposing private block notes publicly. On #23 integration, confirmed-only scans and the review's confirmed/active guard exclude cancellations; exercise cancel and same-service reschedule through its existing owner controls and verify old acknowledgement intervals/history remain unchanged. Reuse those controls instead of adding another mutation here.

The first implemented booked-terms journey passed in the next focused run (26.0 seconds). That run also reached and verified A/B/anonymous/outsider authorization, stale conditions and concurrent retry behavior before failing at missing historical interval/settings context, and separately failed at the absent resource-conflict badge. These were the next red cases, not a claimed all-green run. The implementation now records reviewed settings and retained UTC intervals in the append-only history and uses the preserved interval, current working windows and the same capacity sweep as admission for resource review.

On the accepted stock integration `d740e5bc87a1da417871c1af6cd12e2cbfd143ad`, `E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- appointments.spec.ts` passed **all 10 checks in 2.8 minutes**, including the optimized build, six prior appointment/inquiry journeys, all three new conflict/review journeys and Clerk setup. This verifies capacity-mode review and preserved admission, not yet staff integration. Root and Convex TypeScript checks and `git diff --check` passed before that run.
