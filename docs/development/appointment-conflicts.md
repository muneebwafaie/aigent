# Prospective appointment changes (#24)

Configuration changes govern new admission. Confirmed appointments keep their booked service, price, UTC service/protected interval, time zone and assigned resource. Owner review never moves, extends, cancels or releases a booking.

## Differences and resource conflicts

The configuration review in each owner appointment compares its saved details against the currently published service and current settings. Saving a service draft alone has no effect. Changed effective duration, after-buffer, price, service details or business time zone are review items. Withdrawal keeps existing appointments and produces a review item. These differences describe terms to honor; they do not extend an old appointment to the new service duration or reprice it.

A complete preserved interval outside current business hours, or concurrent preserved commitments exceeding current shared capacity, is an active resource conflict. Capacity counts mixed service lengths and buffers throughout half-open intervals; departures precede arrivals at the same instant. New start spacing, notice and horizon govern admission only, rather than invalidating previously confirmed starts.

Staff mode uses the original staff ID and a capacity of one on that person's calendar. Simultaneous appointments assigned to different people do not share the unused capacity setting. Current staff-hours reductions, loss of service eligibility and soft removal surface resource conflicts; they never transfer a booking to another person or release its buffer. Staff display-name edits preserve the booked name and do not alone create a resource conflict. Business hours also apply. An unexpected resource-model mismatch is flagged rather than reinterpreting the original commitment.

Only confirmed appointments whose protected interval is still active need review. The owner's rounded current minute is advisory for display; acknowledgement recomputes conditions against the server clock. Historical and cancelled records keep their details and review history.

## Deliberate acknowledgement and resolution

The owner enters a note, explicitly checks that the entire commitment is retained and chooses **Keep booked terms and acknowledge**. Configuration divergence becomes an acknowledged review. Resource conflicts continue to say **Resource conflict remains · owner acknowledged**. No appointment write occurs.

To clear a resource conflict, restore suitable business hours/capacity or the original staff member's availability, hours and eligibility; alternatively deliberately reschedule or cancel through the separate appointment-change workflow. Acknowledgement is not that operation. Resource conflicts disappear on recomputation when the offending condition is removed, while history remains available.

Each append-only acknowledgement stores the authenticated owner's identity ID, server timestamp, exact issue messages, retained UTC interval/resource and reviewed settings, including current staff hours where applicable. The owner can reopen paginated review history after reload or later configuration changes. A stale review cannot acknowledge changed booking/configuration/resource conditions. Concurrent exact retries record one decision. A change of conditions requires another review; returning to the identical previously acknowledged state can reuse that decision. Neither private-link tokens nor visitor contact is copied into the review ledger.

## Admission-policy snapshots and compatibility

New bookings retain a diagnostic policy snapshot: model, capacity, business time zone/hours, default duration/buffer, spacing, notice and horizon, plus selected staff hours in staff mode. This complements the existing immutable service/price/UTC interval and staff ID/name snapshots. Availability always counts the actual persisted protected interval, rather than recomputing it from the snapshot or current defaults.

Older appointments without this optional policy remain protected and reviewable. Their UI reports missing historical policy instead of inventing old hours from today's settings. Owner queries and mutations independently authorize active membership and validate the appointment's actual business. Foreign appointment references, anonymous users, outsiders and revoked owners cannot inspect, acknowledge or read history. Public catalog/private-link projections do not expose owner notes or this ledger.

## Verification

The approved seam is the actual owner dashboard, published storefront, private links and their public application APIs on isolated real Convex. The temporary fixture alone supplies the fixed server clock; there is no production clock override or mock persistence. Direct application calls cover contention, stale conditions and foreign references.

The initial focused red run reached the real saved draft and original booking and failed at the absent owner configuration-review state. The first implemented booked-terms journey then passed in 26.0 seconds. The next red cases reached authorization/stale/concurrent retry checks before exposing missing historical interval/settings context, and separately exposed the absent resource-conflict badge.

On accepted stock integration `d740e5bc87a1da417871c1af6cd12e2cbfd143ad`, the following passed **all 10 checks in 2.8 minutes**, including the optimized build, six prior appointment/inquiry journeys, three new conflict/review journeys and Clerk setup:

```sh
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- appointments.spec.ts
```

That run verified capacity-mode behavior: immutable owner/private confirmations after changes; draft/live isolation; new public bookings using new defaults and price; old mixed-duration buffers remaining unavailable under reduced capacity; active hours/capacity conflicts surviving acknowledgement; restoring settings clearing conflicts without deleting history; independent authorization; stale requests and concurrent idempotent acknowledgements. Root/Convex TypeScript checks and `git diff --check` passed.

Staff integration `b6a2e88a7d0076ad98d8f16f635fab5da766746b` was merged at `b36de26`. The focused staff red run reached two real simultaneous bookings on separate calendars and failed at the false shared-pool conflict (one journey failed, setup passed, 23.0 seconds total). Staff review now scopes occupancy to the booked person, captures staff hours and reports hours/eligibility/removal independently. Final staff verification evidence follows after the affected run completes.

## Concurrent #22/#23 integration

At the staff integration above, manual/block and cancellation/reschedule APIs were not yet on integration. Reuse them when they land:

- `appointmentConflicts` currently imports the existing exported `settingsFor` and `commitments` from `appointments`. When #22 moves these to `lib/appointmentAdmission`, update that import to the single shared boundary; do not keep another scan. Shared `admitAppointment` should return `bookingPolicy(settings, timeZone, assignedPerson?.hours)` for website and manual insertions, replacing website-only construction in `reserve`.
- Use #22's `blockedIntervals(ctx, businessId, start, end)` to surface overlapping weekly breaks/time off as resource conflicts. Include their actual intervals in stale review/audit context, without exposing private block notes publicly. Exercise a real owner phone booking and an anonymous walk-in with omitted contact through `appointmentManual.book`; their preserved commitments must behave like website bookings under later settings changes.
- Reuse #23's owner controls for actual same-service moves/cancellation. The review guard and overlap filter already select confirmed commitments. Verify that cancelling clears active conflicts but retains acknowledgement history; a successful move updates the current review while old acknowledged UTC intervals/resources remain unchanged; an unavailable destination preserves the original. No duplicate change mutation belongs in this module.
- Staff cancellation must release only the original person's interval. Staff rescheduling preserves original staff ID/name and commercial snapshots, never substitutes another eligible person, and rejects historical scheduling-model mismatch. Do not manufacture cancelled/manual/staff data solely for a test before its actual workflow exists.

On the staff-integrated tree, `E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e -- appointments.spec.ts staff-appointments.spec.ts` passed **all 15 checks in 4.4 minutes**, including the optimized build, all existing capacity/staff journeys and the new staff conflict journey. It verified independent simultaneous calendars with unused capacity=1, saved staff hours, hours/eligibility/removal conflicts, immutable names/price/duration/buffers, retained resource conflicts after acknowledgement, and a new public booking using changed service settings. Both TypeScript checks passed before that run. Its fixture `/tmp/aigent-e2e-1LKZor`, backend group 758912 and web-server group 763578 were recorded using safe metadata for cleanup verification.
