# Basic pilot: proposed tracer-bullet tickets

Source: https://github.com/muneebwafaie/aigent/issues/4

Status: approved and published as 29 ready-for-agent sub-issues of issue 4 on 2026-12-23; see the published issue index for actual GitHub identifiers. The user confirmed that employee access and custom domains remain higher-tier features, with their architectural groundwork included in the pilot. Social login is now an explicit requirement.

Numbers below are local proposal numbers, not GitHub issue numbers. Blockers list direct prerequisites; transitive prerequisites are omitted. Every implementation ticket includes persisted behavior, backend authorization/validation, usable UI, and tests at the confirmed black-box application seam using isolated Convex data. Visitor journeys work on phones from their first slice. Access checks accompany every slice rather than waiting for a final security ticket.

Use Next.js and Convex. Clerk is the recommended authentication candidate and Vercel the recommended hosting candidate; their capabilities fit the planned membership and hostname model, but neither service has been provisioned or selected through this draft. Establish a stable business ID, explicit owner membership, backend authorization, and a hostname registry now. Do not implement employee invitations, custom-domain onboarding, generic role editors, or other higher-tier workflows for the pilot.

Basic exclusions otherwise apply throughout: no gateways, custom domains, employee access, unified inventory, automated subscriptions, visitor accounts, or required notification provider. Avoid adding horizontal scaffolding, database-only, or tests-only tickets. No prefactoring is needed because application implementation has not started.

## 1. Sign in socially to a provisioned business workspace

**Blocked by:** None.

**What it delivers:** An operator provisions a pilot business; its owner signs in through the configured social provider and reaches an authorized workspace.

- [ ] Establish Next.js, Convex, and an auth integration through a working owner journey, not disconnected setup tasks. Evaluate Clerk as the proposed provider and record the chosen provider and enabled social connections before implementation.
- [ ] Keep owner sign-in/dashboard on a platform-controlled hostname. Include sign-out, session failure/expiry handling, return navigation, and the configured provider's account-recovery path.
- [ ] Keep business identity separate from user identity. Represent a user's business membership and owner permission explicitly so later employee memberships do not require replacing a single-owner-only identity model.
- [ ] If using Clerk Organizations, map the provider organization to the application's stable business ID. Define the authoritative membership source and how changes reach Convex; do not maintain two uncoordinated permission sources or trust a browser-supplied organization ID.
- [ ] Convex verifies identity and membership/permission for private reads and mutations independently of Next.js route protection. A business selector or hostname does not authorize access.
- [ ] Basic enables the owner membership only. Successful social login by an unrelated person does not grant a workspace or permission to create an unprovisioned pilot business.
- [ ] A black-box test signs into isolated businesses, demonstrates authorized access, and rejects cross-business access. Establish controlled test identities without using production users.

## 2. Publish and resolve the correct business website by hostname

**Blocked by:** 1.

**What it delivers:** An owner publishes a minimal website; registered platform subdomains render the corresponding business while unknown hosts and private drafts stay inaccessible.

- [ ] Use one normalized, unique hostname-to-business registry instead of making the business ID depend on parsing a shop slug. Platform subdomains are the first active entries; custom-domain entries can be introduced later through the same lookup.
- [ ] Resolve the trusted request hostname in Next.js, using proxy or server entry points appropriate to the selected Next.js version. Reject unknown hosts and ignore untrusted incoming business-context headers.
- [ ] Pass business context explicitly to direct Convex calls. Backend functions validate ownership of referenced records; public functions expose published information only.
- [ ] Bootstrap the hostname-resolved business ID from the Next.js render into a client-side storefront context. Query/mutation hooks include that ID in their arguments on every direct Convex call; do not depend on proxy headers reaching Convex. Verify calls and reactive updates continue without a page refresh and backend authorization still rejects changed business IDs for private operations.
- [ ] Make all tenant-dependent cache keys and invalidation business/hostname-aware. Test alternating requests for two businesses so one website's content never appears under the other hostname.
- [ ] Reserve platform dashboard/login hosts and reject conflicting shop hostnames. Preserve the distinction between storefront address and authenticated business membership.
- [ ] Owner preview and publication remain separate. No custom-domain onboarding or social login on every storefront domain is required for this slice.

## 3. Deploy and verify the hosted owner-to-storefront journey

**Blocked by:** 2.

**What it delivers:** A provisioned pilot owner signs in, publishes, and opens the correct HTTPS storefront in a deployed environment backed by the matching Convex deployment.

- [ ] Confirm the hosting choice before implementation. Vercel is recommended for this design, not an existing approved deployment. Document the actual platform domain and wildcard/subdomain DNS/certificate arrangement, including who controls its DNS.
- [ ] Separate development/test data and credentials from production. Configure matching frontend, Convex, and auth environments and actual production social-provider callbacks; a development-only login configuration is insufficient.
- [ ] Establish repeatable build/deploy checks and a smoke test of login, authorized workspace access, and hostname-specific publication. The test environment does not share production customer data.
- [ ] Keep provider administration credentials server-side and record where release errors are observable. Record a usable rollback and data-recovery procedure appropriate to the selected services without building a new operations product.
- [ ] Review hosted changes before production activation. This ticket specifies future deployment work; this audit does not create service accounts, deploy, or alter DNS.

## 4. Tailor onboarding to the business's capabilities

**Blocked by:** 2.

**What it delivers:** Owners select merchandise sales, appointments, inquiries, or any combination and see appropriate setup and dashboard entry points.

- [ ] Choices persist; nonessential setup can be skipped and additional capabilities enabled later.
- [ ] Setup, navigation, and empty states reflect enabled capabilities without pretending unbuilt workflows already work.
- [ ] Pilot support can prepare draft setup through an internal operator workflow without obtaining owner publication rights or employee dashboard access.
- [ ] Owner preview and approval are required before prepared changes become public; a comprehensive support console is unnecessary.

## 5. Customize sections and preview website changes

**Blocked by:** 2.

**What it delivers:** An owner edits branding, content, colors, fonts, and predefined sections, then previews and publishes changes to a responsive website.

- [ ] Add, remove, and reorder predefined sections and persist their content and appearance.
- [ ] Draft preview does not change the live site; owner publication applies reviewed changes.
- [ ] Desktop editing and phone/desktop visitor layouts are usable without free positioning or custom code.
- [ ] Persist and serve actual branding/section image uploads with authorized business-scoped updates, appropriate draft/public visibility, and hosted rendering. Reuse the same storage boundary for catalog media.

## 6. Choose and switch templates with publication eligibility

**Blocked by:** 5.

**What it delivers:** Owners choose meaningfully different layouts, preview switches with retained content, and publish only Basic-eligible templates.

- [ ] Available templates differ in layout and styling; provide a usable Basic selection without inventing an agreed per-tier count.
- [ ] Switching retains compatible content and configuration, flags necessary adjustments, and keeps the old site live until publication.
- [ ] Owners can customize and preview a premium template; backend publication checks reject ineligible templates.
- [ ] No upgrade checkout is required; roughly eight to ten templates remains the eventual library direction, not a fixed Basic allowance.

## 7. Create and publish products with variants

**Blocked by:** 4.

**What it delivers:** Retailers manually prepare products using photos and informal records, review drafts, and publish listings with size-and-color variants.

- [ ] Group product photos, enter descriptions, and define variants with a shared product price and optional variant overrides.
- [ ] Draft validation prevents incomplete items becoming sellable; uploading photos alone creates no stock.
- [ ] Visitors browse published products and choose variants on phones; quantity management arrives in ticket 9.
- [ ] Backend validation rejects another business's product or variant references.
- [ ] Persist product photo uploads using the media boundary established here or by section customization, whichever lands first. Verify business-scoped upload/update/delete access and published-image rendering; an image URL field alone is insufficient.

## 8. Prepare an assortment with bulk photos and edits

**Blocked by:** 7.

**What it delivers:** Retailers organize an assortment from phone photos, apply common details across products, and review exceptions before publishing.

- [ ] Group and regroup photos into product drafts, including batches spanning multiple products.
- [ ] Apply shared details in bulk and edit individual exceptions without overwriting unrelated product data.
- [ ] Review and publish completed drafts while incomplete items remain private.
- [ ] Exercise a representative informal-record assortment and record owner effort/corrections without claiming a one-product or ten-minute onboarding target.

## 9. Maintain online stock allocations and movement history

**Blocked by:** 7.

**What it delivers:** Retailers allocate quantities to online variants, adjust them with reasons, and inspect availability and movement history.

- [ ] Record opening allocations, restocks, damage, and corrections per variant and show their effects on published availability.
- [ ] History explains quantity changes; edits cannot silently undo already committed stock as transaction capabilities are added.
- [ ] Shop stock remains outside Basic; no unrecorded in-store sale is assumed to change the allocation.
- [ ] Individual adjustments are usable from the owner dashboard; later order and return slices extend the same movement history.

## 10. Import and reimport a reviewed spreadsheet assortment

**Blocked by:** 9.

**What it delivers:** Retailers map spreadsheet data, preview changes, and apply reviewed product and allocation updates without duplicates or doubled stock.

- [ ] Preview additions, matched updates, and unmatched/ambiguous/invalid rows before applying changes; document matching and conflict rules.
- [ ] Repeating the import updates matched records rather than duplicating products or adding the same stock again.
- [ ] Imported quantities are explicitly reviewed online counts; changes preserve commitments and movement history.
- [ ] Imported items remain drafts until review, and a representative spreadsheet assortment is usable with recorded corrections and assistance.

## 11. Save pickup requests before the WhatsApp handoff

**Blocked by:** 9.

**What it delivers:** A shopper selects variants and quantities, supplies required phone-first details, and submits a pickup request that appears in the owner's dashboard before WhatsApp opens.

- [ ] Persist items, calculated total, shopper details, pickup arrangement, and website transaction source before preparing the reference/summary message.
- [ ] Pending requests and carts reserve no stock; a request remains visible even when the WhatsApp message is never sent.
- [ ] Show on-screen confirmation and a saveable private order link with no visitor account or required email.
- [ ] Private access is restricted to the intended order; a reference number alone grants no access. No live automated messaging is needed for the test.
- [ ] Define private-link scope, invalid/revoked-link behavior, and an owner reissue path. Keep secrets out of logs and analytics; automated phone delivery/recovery is not introduced.

## 12. Accept or reject requests without double-committing stock

**Blocked by:** 11.

**What it delivers:** Owners accept available requests or reject them, and shoppers see the resulting state through their private links.

- [ ] Acceptance checks all requested quantities and commits atomically; failure leaves no partial commitment.
- [ ] Two requests can compete for the last unit, but concurrent acceptance permits only one commitment.
- [ ] Repeating acceptance does not decrement stock again; accepted item details and prices remain stable after catalog edits.
- [ ] Sales appear in stock movement history and quantity edits protect accepted commitments. If spreadsheet import has landed, cover reimport too; otherwise ticket 10 adds that regression when it lands. Neither independent extension must wait for the other.
- [ ] Define and document the minimal order/request lifecycle and rejection behavior rather than inventing an unapproved automatic expiry policy.

## 13. Track order fulfillment and externally collected payments

**Blocked by:** 12.

**What it delivers:** Owners record cash, UPI, or other external receipts and update fulfillment independently; private links show order progress.

- [ ] Acceptance, fulfillment, and payment remain distinct; an accepted unpaid order can be represented.
- [ ] Payment method does not change transaction source, including website pickup orders paid in cash.
- [ ] Owners can identify outstanding amounts and completed fulfillment without gateway integration.
- [ ] Complete a request-to-fulfilled-order pilot journey and record transaction outcome for evaluation.
- [ ] Use explicit INR monetary precision and stable commercial details. Retries must not duplicate receipts; source and payment method remain distinct.

## 14. Offer delivery coverage, standard fees, and exceptional quotes

**Blocked by:** 13.

**What it delivers:** Shoppers request retailer-arranged delivery; owners configure coverage/standard fees and agree exceptional delivery quotes before payment is recorded.

- [ ] Inside-coverage delivery applies the configured fee but never automatically accepts the order or commits stock.
- [ ] Outside-coverage addresses can submit requests for explicit approval and an agreed revised fee.
- [ ] The final agreed total is visible and preserved; payment cannot be recorded against an unresolved delivery quote.
- [ ] Pickup continues to work and the platform does not operate delivery or require courier integration.

## 15. Handle order cancellation requests, returns, and refunds

**Blocked by:** 13.

**What it delivers:** Shoppers request cancellation through private links; owners resolve requests, manage returned merchandise, and record approved external refunds and explicit restocking.

- [ ] Owner review resolves cancellation and return state separately from money returned.
- [ ] Refund approval and external refund recording do not increase stock.
- [ ] An explicit restock of sellable merchandise changes online allocation and history exactly once.
- [ ] Document stock release behavior for cancellation so accepted units are not lost or restored twice; no shopper returns portal or gateway refund API is added.

## 16. Book immediately against shared appointment capacity

**Blocked by:** 4.

**What it delivers:** A business configures services and shared capacity; visitors choose an available time and immediately receive a confirmed appointment and private viewing link.

- [ ] Support business defaults and per-service overrides for fixed duration and after-buffer, independent start-time spacing, basic working hours, and one shared pool across services without staff records.
- [ ] Each booking covers one visitor and one listed service, including business-defined fixed-duration combined services.
- [ ] Capacity counts overlapping service-plus-buffer intervals, including mixed service lengths; concurrent attempts cannot exceed the pool.
- [ ] Visitors see service duration excluding the buffer and book without online payment, account creation, OTP, or required email.
- [ ] Preserve booked service details independently of later configuration, and provide on-screen confirmation/private access without an automated notification dependency.
- [ ] Persist the business time zone and define time-boundary conventions; test local booking times with a controlled clock. Define private-link scope, invalid/revoked-link behavior, and owner reissue independently of automated delivery.

## 17. Book eligible staff or any available staff member

**Blocked by:** 16.

**What it delivers:** Reusing the service catalog, booking flow, and private links from ticket 16, businesses select staff-based scheduling and visitors choose an eligible person or any available person.

- [ ] Businesses select one scheduling model; staff mode uses staff availability and service eligibility instead of a shared capacity pool.
- [ ] Any-available selection assigns an eligible available person atomically; simultaneous requests cannot overlap that person's protected interval.
- [ ] A bookable staff record grants no login or owner privileges.
- [ ] Model changes cannot silently discard confirmed commitments; mixed simultaneous staff/capacity scheduling remains excluded.

## 18. Manage availability, phone bookings, and walk-ins

**Blocked by:** 16.

**What it delivers:** Owners configure breaks, time off, notice/horizon limits and manually enter phone or walk-in appointments that affect public availability.

- [ ] Availability respects working hours, breaks, time off, minimum booking notice, and the rolling future-booking horizon.
- [ ] Manual and website bookings share availability and concurrency rules; transaction source is recorded explicitly.
- [ ] In-person manual bookings allow omitted customer details without relaxing website contact requirements.
- [ ] Apply the shared rules to the business's selected scheduling model; staff-specific integration tests accompany ticket 17 if it lands later.

## 19. Cancel and reschedule appointments through private links

**Blocked by:** 16.

**What it delivers:** Visitors manage the same-service appointment through private links within the business's configured change cutoff, with owner handling afterward.

- [ ] Permit cancellation/rescheduling before the configured business-wide cutoff; block visitor actions afterward and direct visitors to contact the business.
- [ ] Cancellation releases the protected resource interval independently of payment/refund state.
- [ ] Rescheduling claims the destination and releases the original atomically; an unavailable destination preserves the original appointment.
- [ ] Test cutoff boundaries and contention using controlled time and concurrent sessions; service changes initially require business contact.

## 20. Preserve appointments when service settings change

**Blocked by:** 16.

**What it delivers:** Owners change duration, buffers, prices, hours, or capacity prospectively and see conflicts requiring explicit resolution while existing appointments remain intact.

- [ ] Confirmed appointments retain booked details and protected resource commitments after configuration changes.
- [ ] New bookings use new settings without silently moving, extending, cancelling, or freeing an existing appointment.
- [ ] Conflicting appointments are visible to the owner for deliberate resolution rather than being silently rewritten.
- [ ] Changes do not create room for overbooking preserved commitments; test shared-capacity behavior and extend staff-specific coverage in ticket 17.

## 21. Record appointment attendance and in-person payments

**Blocked by:** 18.

**What it delivers:** Owners mark completed, cancelled, or no-show appointments and record external service payments independently of booking origin.

- [ ] Record cash, UPI, and other external methods against website, phone, and walk-in appointments, including anonymous walk-ins.
- [ ] Attendance and payment states remain independent; cancellation does not automatically record a refund.
- [ ] Owner-approved external refund recording is distinct from cancellation and visible for later reporting.
- [ ] Complete a booked-to-attended-and-paid pilot journey and record its outcome without requiring a gateway.
- [ ] Apply explicit INR monetary precision and prevent duplicate receipt/refund recording on retries.

## 22. Build inquiry forms and review submissions

**Blocked by:** 4.

**What it delivers:** Owners configure forms, visitors submit them on the website, and owners review responses in the dashboard.

- [ ] Support text, choice, date, and required fields, including actionable validation on phones.
- [ ] Visitors submit without accounts; only the owning business can review private submissions.
- [ ] Date fields do not reserve appointments, create orders, or consume capacity.
- [ ] Enabled forms coexist with merchandise and services without conditional logic, calculated fields, or file uploads.

## 23. Maintain business-scoped customer records

**Blocked by:** 1.

**What it delivers:** Owners manually add and view customer records for existing relationships, independent of website usage.

- [ ] Create, edit, and find customer records only within the authorized business.
- [ ] Different people can share a phone number without being automatically merged.
- [ ] Records require no visitor accounts and do not turn anonymous in-person transactions into mandatory customer registration.

## 24. Import an existing customer list

**Blocked by:** 23.

**What it delivers:** Owners bring spreadsheet customer lists into the directory with reviewed matching and conflict handling.

- [ ] Preview valid additions, proposed matches, and invalid/ambiguous rows before applying changes.
- [ ] Shared phone numbers alone do not merge people, and repeated imports do not silently corrupt existing records.
- [ ] Imported people appear in the business's searchable directory without needing a website transaction or account.

## 25. Connect customer history across recorded channels

**Blocked by:** 13, 21, 22, 23.

**What it delivers:** Owners view related orders, appointments, inquiries, and recorded spending in a customer's history across website and in-person service activity.

- [ ] Link records using documented identity/association rules without combining people solely by phone number.
- [ ] Existing records can be associated deliberately; anonymous walk-ins remain usable and unlinked until explicitly associated.
- [ ] History reflects source, attendance/fulfillment, payments, and refunds without counting uncollected order value as money spent.
- [ ] Another business's records cannot enter the history even if contact details match.

## 26. Review relevant attention items and business activity

**Blocked by:** 14, 15, 20, 21, 22.

**What it delivers:** Owners see unresolved operational work and a separate filterable chronological activity feed across enabled capabilities.

- [ ] Surface pending requests, outside-coverage delivery quotes, cancellation/return/refund work, appointment configuration conflicts, inquiries, and relevant stock issues using the already implemented workflows.
- [ ] Resolved work clears from attention while its activity remains in the historical feed.
- [ ] Hide irrelevant capability sections; navigation takes the owner to the actual action needed.
- [ ] Separate notification delivery failures from transaction state if delivery is later connected; do not introduce a provider for the pilot.

## 27. Report recorded finances by source and payment method

**Blocked by:** 15, 21.

**What it delivers:** Owners see order value, collected money, outstanding amounts, and refunds separately, combined or filtered by recorded source and payment method.

- [ ] Website orders paid at pickup remain website-originated; walk-ins paid by UPI remain in-person transactions.
- [ ] Filtered and combined figures reconcile with the underlying orders, appointments, receipts, and refunds.
- [ ] Label channel coverage explicitly; unrecorded in-store merchandise sales are unavailable, not zero or part of an asserted whole-business total.
- [ ] Report only relevant enabled capabilities and avoid equating booked/order value with actual receipts.

## 28. Understand website traffic and conversions

**Blocked by:** 11, 16, 22.

**What it delivers:** Owners see basic website traffic and conversions for orders, appointments, and inquiries and can optionally configure an external analytics integration.

- [ ] Define and expose a small documented set of basic traffic/conversion metrics; distinguish a saved request from acceptance or payment.
- [ ] Track relevant enabled workflows without treating private management pages or owner previews as public conversions.
- [ ] An optional external provider integration is testable without live credentials and does not become a requirement for built-in analytics.
- [ ] No external destination or integration account is provisioned implicitly; provider choice remains an implementation decision within the agreed optional capability.

## 29. Operate the essential dashboard workflows on a phone

**Blocked by:** 5, 26, 27, 28.

**What it delivers:** Owners use a coherent mobile overview with relevant analytics and essential operational actions while full editing and bulk work remain desktop tasks.

- [ ] Show an at-a-glance overview and allow viewing orders, appointments, inquiries, relevant analytics, and the website preview.
- [ ] Accept/reject requests, update fulfillment, adjust individual variant allocations, and make limited availability changes using the underlying workflows.
- [ ] Mobile actions preserve authorization and concurrency behavior; no separate duplicate business logic is introduced.
- [ ] Test representative phone-sized owner journeys; keep website editing, bulk catalog work, and advanced configuration on desktop.

## Coverage and pilot verification

All 94 parent user stories are allocated below. Cross-cutting stories intentionally appear in more than one ticket.

| Parent stories | Tickets |
| --- | --- |
| 1–3, 90, 93 | 1–3; authorization is also required in every slice |
| 4–6, 92 | 4 |
| 7–13 | 5–6 |
| 14–18 | 2, 29 |
| 19–20 | Visitor journeys in 7, 11, 16–19, 22 |
| 21–25 | 7–8, 10 |
| 26–27 | 7 |
| 28–31 | 9–10, 12 |
| 32–33 | 9, 12, 15 |
| 34–37, 39, 77–78, 91 | 11; appointment equivalents in 16 |
| 38 | 12 |
| 40–41, 86 | 13; appointment equivalents in 21 |
| 42–46 | 11, 14 |
| 47–49 | 15 |
| 50–58, 61–64 | 16–17 |
| 59–60, 65 | 18 |
| 66–67 | 21 |
| 68–70 | 19 |
| 71–72 | 20 |
| 73–76 | 22 |
| 79–80 | 11, 16, 26; automated delivery itself remains excluded |
| 81–83 | 23–25 |
| 84 | 26 |
| 85, 87–88 | 27 |
| 89 | 28 |
| 94 | Pilot evidence collected across 8, 10, 13, 21, 28 and the verification below |

Ticket 3 gates admitting real pilot businesses; local capability development can proceed once its own prerequisites are complete. The first three slices replace the old bundled first ticket.

After the slices land, pilot verification uses real spreadsheet and informal-record assortments, fulfilled orders or attended appointments, repeat owner use, and response to an actual subscription offer. Record owner time, corrections, and assistance without inventing approved numeric targets. This is a release acceptance activity, not a horizontal test-only implementation ticket or a new requirement to build a pilot research dashboard.

The user approved the revised breakdown. All 29 tickets were published in dependency order with ready-for-agent, native sub-issue relationships, and native blocking edges. The parent title, body, state, and labels were verified unchanged. Proposal numbering is retained here for review history; the published issue index maps it to GitHub issue numbers.

## Higher-tier groundwork and deferred workflows

The pilot establishes the membership/authorization boundary, stable business identity, hostname registry, and deployment topology needed for future employee access and custom domains. Basic remains owner-only and uses platform subdomains.

The foundation audit describes two later slices: employee invitations with role assignment/revocation and backend permission enforcement, and business-owned domain onboarding with DNS instructions, ownership/routing/TLS verification, and activation/removal. These do not gate the Basic pilot and will not be published as Basic implementation children. A simple restricted employee role was agreed previously; a granular role editor remains outside the present scope.

The audit also assigns storage, private-link lifecycle, cache isolation, environment/deployment configuration, time-zone handling, monetary precision, and repeat-action behavior to the slices that first need them. It proposes Clerk and Vercel based on official integrations; no accounts, production deployment, or DNS changes are authorized or performed by drafting these tickets.
