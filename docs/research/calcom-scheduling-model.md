# Cal.com research for our appointment model

Researched 2026-11-21 using Cal.com's official help, API v2 reference, and official source repository. Product constraints come from [product discovery](../product-discovery.md) and [glossary](../../GLOSSARY.md). This is research and a proposed model, not an accepted product decision or a plan to integrate Cal.com.

## Answer to duration, buffers, and four per slot

Cal.com supports a business-set duration for each booking link/event type. Multiple durations are an optional extension where the business offers a list and the visitor chooses. Our product can use fixed durations without offering that choice. Cal.com also separates start-time intervals from appointment length, and buffers from both. [Create your first link](https://cal.com/help/event-types/create-first-event), [multiple durations](https://cal.com/help/event-types/multiple-durations), [event-type API](https://cal.com/docs/api-reference/v2/event-types/create-an-event-type).

Recommendation: give each listed service one owner-set duration, and keep start spacing and before/after buffers as separate values. A combined service is another fixed-duration listing. Visitors choose a service and time, never an arbitrary length. A business-wide default can reduce setup effort without requiring all services to last equally long. Per-service versus business-wide duration is still a founder decision.

“Four appointments per half-hour slot” needs a separate definition. It can mean four new appointments starting every half-hour, or at most four appointments occupying the pool at once. These coincide only under restricted duration/buffer rules. Cal.com's seats mean attendance places in a shared session; they do not establish a staffless pool for independent services. [Offer seats](https://cal.com/help/event-types/offer-seats).

Recommendation for discussion: one business-wide pool of four interchangeable units, each booking using one unit for its duration plus buffers. This supports independent bookings without staff records and avoids admitting more work than the pool can handle. If the founder instead means an arrival quota of four starts per slot, choose and name that rule explicitly. Do not silently treat it as concurrent capacity.

## What Cal.com documents

### Fixed duration, optional choices, and candidate starts

The event-type API requires `lengthInMinutes`. Its optional `lengthInMinutesOptions` offers alternative lengths and must include the default length. The official help describes a visitor choosing from those lengths. Thus fixed duration and multiple-duration choice are separate configurations. [Event-type API](https://cal.com/docs/api-reference/v2/event-types/create-an-event-type), [multiple durations](https://cal.com/help/event-types/multiple-durations).

`slotInterval` controls candidate start spacing. Cal.com's API example keeps a 60-minute event but changes its starts from 09:00, 10:00, 11:00 to 09:00, 09:30, 10:00, 10:30 when the interval becomes 30 minutes. Its default interval follows event length. This does not turn the appointment into a 30-minute event. [API field definitions](https://cal.com/docs/api-reference/v2/event-types/create-an-event-type), [custom time-slot intervals](https://cal.com/help/event-types/custom-time-slots).

Product implication, derived: displaying both 09:00 and 09:30 for one staff member does not promise both can be booked. If a 60-minute appointment confirms at 09:00, the overlapping 09:30 choice must disappear or fail when submitted. A start grid controls choices; it does not enforce a rest period or add capacity.

### Buffers and stored booking times

Cal.com configures before/after buffers per booking link. They protect time around the meeting and participate in conflict checking. Its help explicitly says buffers of the existing meeting and the proposed meeting can stack. [Event buffers](https://cal.com/help/event-types/event-buffer).

The source makes the distinction precise. `getBookingData` derives an omitted end from start plus event length; `createBooking` stores event start/end. Separately, `getBusyTimes` expands an existing booking's start by its own before-buffer plus the candidate's after-buffer, and its end by its own after-buffer plus the candidate's before-buffer. This is availability padding, rather than lengthening the stored appointment's start/end. This finding concerns those source paths, not a guarantee about every external calendar integration. [Booking data](https://github.com/calcom/cal.com/blob/ae027bb70e694e2d2c44569f398d6cbcee0389b1/packages/features/bookings/lib/handleNewBooking/getBookingData.ts#L25-L32), [stored booking](https://github.com/calcom/cal.com/blob/ae027bb70e694e2d2c44569f398d6cbcee0389b1/packages/features/bookings/lib/handleNewBooking/createBooking.ts#L183-L190), [buffer calculations](https://github.com/calcom/cal.com/blob/ae027bb70e694e2d2c44569f398d6cbcee0389b1/packages/features/busyTimes/services/getBusyTimes.ts#L130-L182).

Derived example: an existing 10:00 to 10:30 appointment with a 10-minute after-buffer, followed by a new appointment with a 5-minute before-buffer, requires the next appointment to start no earlier than 10:45. On a half-hour start grid, its next possible start is 11:00. A 15-minute grid could offer 10:45. Setting both buffers to 10 minutes means a 20-minute gap between successive appointment bodies, not 10.

Recommendation: show visitors the actual service time, such as 10:00 to 10:30. Store duration and buffers as booking snapshots so editing a service later does not silently rewrite existing commitments. Explain additive buffers to owners; use an after-buffer alone for a simple cleanup gap.

### Working hours, overrides, and timezones

Cal.com supports named schedules, default schedules, and schedule selection per booking link. Weekly availability can contain several ranges per day, allowing a lunch break. A date override supplies different hours or makes a date unavailable. Each schedule has a timezone. The schedule API represents weekday ranges and dated overrides separately. [Availability setup](https://cal.com/help/availabilities/availability-dashboard-overview), [date overrides](https://cal.com/help/availabilities/date-overrides), [schedule API](https://cal.com/docs/api-reference/v2/schedules/create-a-schedule).

The slots API accepts UTC search bounds and a timezone for returned slot times. Those are distinct from the timezone used to define a working schedule. [Available slots API](https://cal.com/docs/api-reference/v2/slots/get-available-time-slots-for-an-event-type).

Recommendation: define recurring hours and date overrides in the business's IANA timezone, initially commonly `Asia/Kolkata`. Store booking instants in UTC and retain the business timezone for display and date-policy calculations. Browser timezone must not shift business opening hours. A date override should replace that date's normal ranges; breaks and time-off blocks remove availability. In staff mode, intersect business opening hours with staff availability. In capacity mode, use the pool's availability without inventing staff records. Decide explicitly whether buffers must fit within opening hours; a conservative launch rule requires the full protected interval to fit. This boundary rule is our proposal, not a verified Cal.com behavior.

### Minimum notice and booking horizon

Cal.com's minimum notice prevents bookings too close to the appointment; current help says it uses the higher of the booking link's value and schedule minimum. Its future-booking limit supports calendar/business-day windows or a date range. These govern new booking availability, not how late an existing visitor may cancel. [Minimum notice](https://cal.com/help/event-types/min-notice), [future-booking limits](https://cal.com/help/event-types/limit-future-bookings).

Recommendation: start with one business-configured minimum notice and a rolling calendar-day horizon, and define the exact boundary in the business timezone. Keep cancellation/rescheduling cutoffs separate. Example: at 09:10, two hours' notice excludes 11:00; the first half-hour-grid start is 11:30 if otherwise free. No particular notice period or horizon has been agreed.

### Individual, round robin, and collective scheduling

| Cal.com concept | Documented behavior | Relevance to our scope |
| --- | --- | --- |
| Individual link | An event type belongs to an individual user; slot queries can identify that user's event type. | Similar availability semantics to choosing one eligible staff member, without importing Cal.com accounts. |
| Round robin | Without a common schedule, offers the union of hosts' slots and assigns an available host. Priorities, weights, and least-recently-booked selection are documented. | Useful reference for “any available”; we only need one eligible staff assignment. |
| Collective | Several team members co-host the same meeting. Default availability checks each member; a common schedule can override their availability schedules. | Outside the initial one-staff appointment model; does not mean four independent appointments. |

Sources: [individual slot identification](https://cal.com/docs/api-reference/v2/slots/get-available-time-slots-for-an-event-type), [round robin](https://cal.com/help/event-types/round-robin), [collective](https://cal.com/help/event-types/collective-events).

Recommendation: “any available” means any staff member eligible for the selected service and free for its protected interval. Select and reserve a concrete staff member when accepting the booking or payment hold. Use a simple deterministic tie-break initially; weighting and complex routing are unnecessary. Staff are owner-managed schedule records, with no dashboard accounts.

### Seats are shared-session attendance

Cal.com's help presents seats for classes, seminars, and webinars. Attendees fill a session's places and share a location. Its source links a new seat to an existing booking, updates the calendar attendees, and keeps that shared booking UID. This supports multiple attendees in one appointment, rather than proving independent cross-service capacity. [Offer seats](https://cal.com/help/event-types/offer-seats), [seat creation](https://github.com/calcom/cal.com/blob/ae027bb70e694e2d2c44569f398d6cbcee0389b1/packages/features/bookings/lib/handleSeats/create/createNewSeat.ts#L159-L219).

The busy-time source also treats remaining seats as nonblocking only for the same event type; another event type remains blocked. Therefore copying `seatsPerTimeSlot = 4` is not evidence of a shared pool across haircut, facial, and combined-service listings. [Seated busy-time handling](https://github.com/calcom/cal.com/blob/ae027bb70e694e2d2c44569f398d6cbcee0389b1/packages/features/busyTimes/services/getBusyTimes.ts#L137-L178).

### Temporary reservations and concurrency evidence

Cal.com's reserve-slot API temporarily removes availability and defaults to five minutes. It accepts event type, start, optional variable duration, and an authenticated custom reservation duration. It returns a reservation UID and expiry; companion endpoints retrieve, update, and delete reservations. Five minutes is Cal.com's default, not our chosen payment deadline. [Reserve a slot](https://cal.com/docs/api-reference/v2/slots/reserve-a-slot).

The inspected reservation service checks overlapping bookings/reservations before creating a reservation. Its repository filters expired reservations by `releaseAt` and creates the record separately. These methods do not themselves demonstrate an atomic check-and-reserve transaction, cross-event-type pool accounting, or complete payment reconciliation. This is a limited source observation, not a claim that all Cal.com booking paths have a race. [Reservation service](https://github.com/calcom/cal.com/blob/ae027bb70e694e2d2c44569f398d6cbcee0389b1/apps/api/v2/src/modules/slots/slots-2024-09-04/services/slots.service.ts#L95-L215), [reservation repository](https://github.com/calcom/cal.com/blob/ae027bb70e694e2d2c44569f398d6cbcee0389b1/apps/api/v2/src/modules/slots/slots-2024-09-04/slots.repository.ts#L39-L94).

There is explicit race protection when adding a seat to an existing shared booking. The source locks the booking row inside a transaction, reads the current seat count again, rejects a full session, and adds the attendee/seat in that transaction. This does not establish equivalent guarantees for the first booking, all reservations, or our staffless pool. [Atomic seat addition](https://github.com/calcom/cal.com/blob/ae027bb70e694e2d2c44569f398d6cbcee0389b1/packages/features/bookings/lib/handleSeats/create/createNewSeat.ts#L36-L104).

## Proposed minimal model for our product

Everything in this section is a recommendation, subject to the open decisions below. It describes scheduling invariants without selecting tables, libraries, or API shapes for Next.js/Convex.

| Record or rule | Minimum meaning |
| --- | --- |
| Business scheduling policy | One mode, timezone, open hours, dated exceptions, start grid and its anchor, notice, horizon, visitor change cutoffs. |
| Listed service | Fixed owner-set duration, fixed price/free setting, before/after buffers, and eligible staff in staff mode. A combined service is one listing. |
| Staff schedule | Staff ID, eligible services, working ranges, breaks and time off. Only present in staff mode. |
| Capacity pool | One business-wide pool initially, positive integer capacity, working ranges and closures. No staff IDs. Services share the pool. |
| Appointment | Business, one visitor, one service, actual UTC start/end, duration/buffer/price snapshots, chosen staff or pool, lifecycle status, private management capability. |
| Payment hold | Appointment attempt, staff or pool occupancy, protected interval, expiry, payment reference and status. Unexpired holds consume the same capacity as confirmed appointments. |
| Manual commitment | Owner-entered appointment or time-off block. It affects website availability through the same occupancy rules. |

For start `s`, duration `d`, before-buffer `b`, and after-buffer `a`, the visitor's appointment is `[s, s+d)`. Its protected interval is `[s-b, s+d+a)`. Half-open intervals let one protected interval end exactly when another begins.

In staff mode, no active protected intervals for the same staff member may overlap, even across services. In pool mode, every booking uses one unit throughout its protected interval. At every instant, confirmed bookings plus unexpired holds plus explicit capacity blocks must remain at or below the pool limit. Count peak simultaneous occupancy, not every appointment that overlaps the candidate somewhere: several sequential appointments can touch different parts of one long candidate without occupying capacity simultaneously. A pool-wide closure consumes all capacity; a reduction by one consumes one unit. These semantics need founder acceptance.

Start times must be on the chosen business-local grid and satisfy hours, exceptions, notice, horizon, and occupancy together. Define a stable grid anchor, such as each day's opening time. A 30-minute interval beginning at 09:15 produces different choices from a clock-aligned 09:00 grid. Do not infer grid alignment from duration.

### Concrete four-unit examples

These are consequences of the proposed concurrent pool model, not Cal.com guarantees. Assume a half-hour grid anchored at 09:00, capacity four, no other bookings, and sufficient opening hours.

| Commitments at 09:00 | Can four more start at 09:30? | Earliest next start for all four units |
| --- | --- | --- |
| Four 30-minute services, no buffers | Yes, the first four end at 09:30. | 09:30 |
| Four 30-minute services, 10-minute after-buffer | No, all units remain occupied until 09:40. | 10:00 on this grid; 09:40 only on a compatible finer grid. |
| Four 60-minute services, no buffers | No, all units remain occupied until 10:00. | 10:00 |
| Three 30-minute services with 10-minute after-buffer | Only one more can start at 09:30, assuming that unit stays free for the new service's full protected interval. | Four new starts become possible at 10:00 if the fourth unit was not booked. |

With an arrival-quota model, four 60-minute services at 09:00 and another four at 09:30 could all be admitted, creating eight concurrent appointments. That can be correct for a business selling arrival windows, but it is a different promise. Buffers cannot simply decrement only the original start bucket if they are meant to protect actual processing capacity.

If the founder wants exactly four independent 30-minute appointments every half-hour *and* a 10-minute cleanup period per appointment, four units cannot sustain a full batch every half-hour. Either increase start spacing, reduce service duration to leave cleanup inside the cycle, increase available capacity, or accept reduced availability. Keep the visitor-visible service length honest.

### Accepting and changing bookings

1. Treat displayed availability as advisory. On submission, atomically recheck the current policy and occupancy and claim staff time or pool capacity. Manual entries use the same check. Two requests for the final free unit must yield one success, not two.
2. A free booking claims capacity and confirms immediately, without a phone verification step or manual approval queue. A paid booking requires a connected gateway and claims capacity as a temporary payment hold before payment begins. The hold includes buffers.
3. Verified payment success converts a valid hold into a confirmed appointment without counting occupancy twice. Payment failure or expiry releases it. Duplicate/out-of-order callbacks and repeated submissions must not create duplicate appointments or revive released capacity. Availability ignores expired holds even if background cleanup has not run.
4. Late success after release needs an explicit policy. A safe proposal is to confirm only if capacity can be claimed again atomically; otherwise flag the payment for owner resolution/refund approval, without double-booking or silently promising an appointment. Hold lifetime and this policy remain open.
5. Private links authorize operations on one appointment only. Show the confirmation and link on-screen; notification failure does not invalidate the appointment. Keep phone-first communication and no visitor accounts.
6. Enforce visitor cancellation/reschedule cutoffs on the backend using the original appointment start. After the cancellation cutoff, block self-cancellation and direct the visitor to the business. Rescheduling must claim a valid destination and release the original atomically, preserving the original if the destination fails. Retain prepaid value for an unchanged-service move only if that payment rule is agreed. Cancellation does not itself approve a refund; owner refund approval remains separate.

Cal.com's documented reschedule/cancel disabling affects both organizers and guests; its API also documents a minutes-before setting for rescheduling. Our visitor cutoff should be its own rule so the owner can still manage the appointment. Do not copy an all-party disable toggle as the business policy. [Cal.com cancel/reschedule controls](https://cal.com/help/event-types/disable-canceling-rescheduling), [event-type API](https://cal.com/docs/api-reference/v2/event-types/create-an-event-type).

## Remaining founder decisions

- Is standardized duration per service, or one duration for every service in a business? Recommendation: per service, optionally seeded from a default.
- Does “four per half-hour” mean four starts per bucket or four concurrent protected appointments? Recommendation: concurrent occupancy if it represents work capacity. Is one shared pool sufficient across all listed services? Recommendation: one at launch.
- What is the start interval and grid anchor? Should owners configure it, or should a simple default apply? Duration, start spacing, and buffer must remain distinct even if the UI supplies defaults.
- Are buffers per service or business-wide, before, after, or both? Do they add between consecutive appointments, as proposed? Must the entire protected interval fit inside hours? Can pool capacity or closures vary by date/time?
- What minimum notice, booking horizon, payment hold lifetime, and exact cutoff boundaries apply? Are cancellation and rescheduling cutoffs the same? What should happen to holds when an owner changes hours, capacity, or services?
- How should an expired hold with successful payment be resolved? How does prepaid rescheduling work? Can an owner override conflicts, and if so how are over-capacity commitments presented? No override should be implicit.

The research does not reopen decided scope. Keep one mode per business, one visitor and one listed service per booking, owner-only dashboard access, no mandatory email or phone verification for free appointments, connected-gateway full prepayment, and owner-approved refunds. Cal.com now documents phone-only booking forms, so email-first assumptions are unnecessary even as a reference. Its paid-booking offerings include payment/no-show options beyond our scope. [Phone-only booking](https://cal.com/help/event-types/create-phone-only-event-type), [paid bookings](https://cal.com/help/bookings/paid-bookings).

## Evidence limits

Official documentation is live and can change. Repository observations are pinned to the inspected `main` tree at commit `ae027bb70e694e2d2c44569f398d6cbcee0389b1`; hosted deployment parity was not verified. The current event-type API page specifies version `2026-06-12`, while the inspected slot reservation API specifies `2024-09-04`; “v2” alone does not imply one uniform schema version. [Event-type reference](https://cal.com/docs/api-reference/v2/event-types/create-an-event-type), [reservation reference](https://cal.com/docs/api-reference/v2/slots/reserve-a-slot).

No account, gateway setup, runtime integration, or concurrency experiment was performed. The reviewed sources establish the distinctions above, but do not prove that Cal.com offers our exact staffless, cross-service pool or our required paid-booking guarantees. The scheduling and payment invariants proposed here need to be implemented and tested in our backend independently.
