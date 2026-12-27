# Appointments

The shared-capacity foundation below is extended by [staff scheduling](staff-scheduling.md) (#21).

The approved test seam is the actual owner dashboard, anonymous published storefront and private appointment view against isolated persisted Convex. Direct calls to these same public application interfaces cover contention and authorization that cannot reliably be orchestrated by clicking.

## Time and capacity conventions

A business has one IANA time zone and one shared concurrent pool. Default settings are capacity 1, 30-minute service, no buffer, starts every 15 minutes, 60 minutes' minimum notice and a 30-day rolling horizon. Hours default to 09:00–17:00 Monday–Saturday, Sunday closed. Owners can change these, including individual service duration/buffer overrides. Combined services are ordinary named fixed-duration services.

All intervals are half-open: [start, protected end). Protected end = start + service duration + after-buffer. Another appointment may begin exactly at that end. Candidate starts are anchored to each day's opening time, independently of duration. The complete protected interval must fit within one open working interval. Overnight hours and split shifts are not included in this ticket. Minimum notice and horizon compare UTC instants, inclusively, against server time; a horizon day means 24 elapsed hours. Service and buffer are elapsed minutes. Candidate days and hours use the persisted business time zone, never the browser's time zone. Nonexistent DST times are skipped; repeated times are separate instants with displayed UTC offsets.

Input bounds are capacity 1–100, start spacing 5–240 minutes, notice 0–43,200 minutes, horizon 1–90 days, and service price ₹0–₹1,000,000. Duration is 1–720 minutes, after-buffer 0–720 minutes, total protection at most 1,440 minutes. This invariant applies to every confirmed snapshot and bounds the overlap scan independently of later settings. Capacity uses a sweep of interval endpoints, with departures before arrivals at equal instants. Availability subscriptions refresh with the browser’s current minute as an advisory preview; caller-supplied time never controls admission. An atomic Convex mutation uses its server clock and rechecks publication, current service, hours, notice, horizon and all overlapping commitments before insertion. Reads are bounded; unusually dense days fail closed rather than assume missing appointments are free.

## Publication, snapshots and private access

Services have stable IDs and separate draft/published details. Saving a service draft does not change its live version; publication and withdrawal are explicit. Settings take effect for new bookings immediately. Confirmed appointments retain the published website title/contact, service name/details and price, duration, buffer, time zone, start and end instants, and phone-first visitor contact. Configuration changes never move/cancel commitments or shorten their protection. Staff selection is documented in the staff-scheduling extension. Private cancellation/rescheduling is documented in the [appointment-changes extension](appointment-changes.md). Manual bookings/breaks/time off, conflict-resolution workflows and payments have dedicated subsequent tickets.

Private links grant access only to one appointment in one business. They now support visitor cancellation and same-service rescheduling strictly before a configurable business-wide cutoff, with separately authorized owner handling afterward; see [private appointment changes](appointment-changes.md) for cutoff, retry and snapshot semantics. A record ID is insufficient. A standard secure 256-bit random bearer secret is generated server-side; only its SHA-256 digest is stored. The fragment keeps the secret out of server request URLs/referrers. Private views survive capability withdrawal and hostname changes; they do not depend on storefront publication. Invalid, mismatched and revoked links return the same unavailable state without contact details. Active owners can revoke or reissue links; reissue immediately invalidates the old secret and displays the replacement for manual sharing. No automatic delivery/recovery provider is selected.

## Controlled-clock verification

The isolated test wrapper replaces only its temporary deployment's clock adapter with an initial 2030-01-07T03:30:00Z clock. Historical model-switch tests advance that disposable adapter, synchronize its temporary clock query and restore the baseline afterward. Production always uses server time and has no clock query or public override. Browsers use Playwright's clock at the same instant. Tests do not change application authorization or persistence.

## Owner and visitor workflow

Enable Appointments in business capabilities, preview and approve that capability draft, and publish the website. In Appointments setup, save the shared pool, time zone and weekly hours; add service drafts and explicitly publish each service. Saving a service draft keeps its last published version live. A visitor chooses a published service and local date/time, supplies a name and phone, and receives an immediate persisted confirmation plus a saveable private viewing link. A priced service is payable directly to the business, without an online payment step.

The owner sees the booked details, protected end, transaction source and private-link controls in Confirmed appointments. Disabling the appointment capability retains that records panel for existing commitments. Revocation changes private access only; reissue displays the replacement link once in the current owner session. Reloading does not reveal an existing secret. If the replacement was not saved, reissue again and manually share the new link.

Run focused checks and the final integrated production suite under the shared lock:

```sh
flock /tmp/aigent-local-e2e.lock npm run test:e2e -- appointments.spec.ts
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e
npm run typecheck
npx tsc --noEmit --project convex/tsconfig.json
```

The wrapper keeps traces off and disables the runner’s automatic failure-page snapshots. Private-link navigation/href helpers report failures without embedding the URL, and negative action assertions mask successful secret-bearing results. Order, capacity-appointment and staff-appointment journeys poll plain observable values for UI assertions: the installed Playwright locator matchers embed ARIA failure snapshots even when `PLAYWRIGHT_NO_COPY_PROMPT` disables teardown snapshots. Token comparisons avoid printing the bearer secret. No production users, account configuration, deployments or delivery providers are used.

## Verification evidence

On 2026-12-27, the six appointment journeys passed through the real owner UI, published storefront, private links and public application operations. Coverage includes persisted phone-only confirmation with a priced service; mixed-duration overlaps, protected buffers, last-capacity contention and half-open adjacency; draft/live service isolation and immutable booked details after duration/buffer/price/hours/capacity/time-zone changes; invalid, mismatched, revoked and owner-reissued private links; active owner and foreign-reference authorization; inclusive notice/horizon boundaries, closing-time protection, browser-independent local times, a New York DST gap and a Sydney repeated hour with its earlier occurrence already occupied.

The inquiry-date regression configures the real date-field form and a published service through the owner UI, records actual availability, submits the inquiry and reopens its saved response, and verifies unchanged availability and no appointment. The same visitor then books that still-available time, sees persisted confirmation, and the owner sees the appointment and its protected interval. This passed both focused verification and production-mode verification, including a white-text Studio website on a phone viewport. It completes the cross-workflow acceptance regression required by #26.

The combined production-mode run included integration `92dacbe0f845af8063bd85787da39242c7a63430` (catalog, forms, templates, media, imports and preview preparation): **63 of 64 checks passed**, including all six appointment journeys and all inquiry/catalog workflows. The remaining email-code sign-in check reached its correct workspace URL but hit its five-second heading wait while the app still displayed “Connecting to your workspace…”. Its authenticated-workspace wait now uses the existing 15-second navigation budget. The focused production-mode authentication suite then passed **all six checks**, including actual email-code sign-in, safe navigation, sign-out, real provider-token expiry and provider-ended session recovery. Both optimized builds and root/Convex TypeScript checks passed. This is a full run plus a targeted auth recheck, not a claim of one uninterrupted 64-check green run.

Red/green checks observed the missing owner setup, the private workspace name being used instead of the published business title, ambiguous repeated-hour labels when the other occurrence was full, and white appointment text on a white Studio card. Their corresponding workflows passed after the fixes. An earlier integrated run also exposed temporary appointment fixture memberships in the shared test owner's workspace list; per-test revocation now preserves the existing expiry and membership-revocation tests. All test businesses/data are confined to the isolated backend, and the wrapper cleans its dedicated Clerk identities and local resources. No lasting server or deployment is required.

The preview's operator-only smoke cleanup now refuses businesses containing appointment settings, service drafts or appointments, protecting those records from orphaning. That hosted-only cleanup guard was typechecked/reviewed and was not invoked; this feature task neither deployed nor changed hosted resources. Staff scheduling is implemented in the linked extension. Private changes are implemented in the linked appointment-changes extension. Breaks/time off/manual entry, conflict resolution and payments remain their assigned subsequent tickets. No remaining #20 behavioral gap or extra manual acceptance gate is identified.
