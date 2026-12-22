# Retail and service platform discovery

## Current scope: Basic pilot

Build and release **Basic only** for the pilot. Both higher tiers must be ready before the full public launch. The sections below also preserve decisions for that later milestone. Higher-tier features and their detailed design do not block the pilot.

| Area | Basic pilot |
| --- | --- |
| Website | One location, one website on a platform subdomain, Basic templates and editable sections. |
| Retail | Catalog imports and bulk editing, online stock allocations and movement history, WhatsApp order requests, pickup or retailer-arranged delivery, manual payment tracking and returns. |
| Services | Forms and scheduling by staff or shared capacity. Include phone bookings, walk-ins and payments collected in person. No online prepayment. |
| Access | Owner-only dashboard, mobile overview with essential actions, accountless visitors and private management links. |
| Reporting | Customer directory, activity feed and basic analytics covering the channels actually recorded. |

The pilot excludes standalone shop sales, unified stock, employee logins, custom domains and payment gateways.

**Pilot access (Q98).** The team provisions each participating business and manages its subscription status manually. The team can collect pilot fees directly. Automated billing, trial expiry and plan changes come after the pilot. The 14-day Professional trial applies to the full public launch.

**WhatsApp notifications (Q99).** Closed for pilot discovery. The founder will research automated messaging separately. This leaves the sender arrangement and fallback channel undecided. Shopper-initiated WhatsApp ordering, on-screen confirmations and private management links remain in scope.

## Agreed direction

- The initial retailer is an independent clothing retailer with one physical shop, managed by an owner or small team.
- At launch, each business brings visitors to its own website. The platform helps owners publish, share and operate their sites. Basic discoverability and sharing are in scope. A consumer marketplace, shared directory and search across businesses are deferred. The platform makes no promise to supply leads or orders.
- Support for other retail categories is a longer-term goal.
- The basic subscription includes website creation, commerce and inventory, forms, and appointments. Businesses enable the capabilities they need; usage limits and price remain open.
- Each basic subscription covers one business website and one physical location. Multi-location management is deferred.
- The full public launch includes Basic and two higher tiers. Differentiate them through template selection, service levels, usage allowances and a few exclusive features. Professional and Business are working names.
- Basic uses a platform subdomain and WhatsApp order requests. Custom domains and payment gateway connections require an upgrade. Businesses on Basic can arrange payment directly with shoppers and accept appointments without online prepayment.
- At full launch, the 14-day free trial starts when the business creates its workspace. No subscription payment details are required upfront. It offers Professional features, including live publication, custom domains and gateway connections, with a reduced notification allowance and no assisted onboarding. Actual online payments and prepaid appointments still require a connected gateway.
- If the trial expires without a subscription, show a neutral unavailable page and stop new orders, appointments and form submissions. Honor payment attempts already underway and allow the owner to resolve requests submitted before expiry, subject to existing payment and availability rules.
- Retain the expired trial workspace for seven days. Communicate the expiry and removal deadlines clearly, send reminders and restore the site if the owner subscribes during that window. Handle outstanding commitments and required transaction records separately from workspace removal.
- After trial expiry, owners retain restricted dashboard access to manage outstanding commitments and refunds. Existing private links continue to support order tracking, cancellation requests and appointment changes under the usual rules until those commitments are resolved, even beyond the seven-day workspace recovery period.
- Before switching from the Professional trial or a higher paid plan to Basic, show the owner which features they will lose and require a Basic-eligible template. On transition, use the platform subdomain and disable gateway checkout for new transactions, including appointment prepayment. Preserve configurations where possible for a future upgrade.
- The core commercial model is a software subscription without a platform commission on sales or bookings. Subscription price, exact usage limits and gateway fees remain open.
- The subscription includes a transactional notification allowance. Owners can see usage and must approve any extra charges before they incur them. Set the allowance and additional rates after choosing a provider and measuring pilot usage. This does not include marketing campaigns.
- The initial library targets roughly 8 to 10 templates with different layouts and styling. The number available varies by plan. Businesses can add, remove, and reorder predefined sections and change content, colors, and fonts. Free positioning, custom code, and a full design canvas are deferred.
- Owners on any plan can customize and preview premium templates with their own content. Publication requires a plan that includes the selected template. Offer previews of other premium features where practical.
- Template switching should retain as much existing content and configuration as possible. Preview the new template and identify adjustments before publication, keeping the current site live meanwhile. Exact mappings and layout-specific retention limits remain open; perfect retention has not been promised.
- At full launch both higher tiers share inventory across shop and website sales. The highest tier includes lightweight in-store sales recording. Defer the exact shop-sale workflow for the middle tier until after the pilot. Full POS, including receipt printing, barcode hardware and cash register management, remains deferred, as does WhatsApp marketing.
- Manually recorded in-person transactions may be anonymous or linked to a new or existing customer. Optional customer details for a walk-in do not change the contact requirements for online orders or bookings.
- The first release requires internet connectivity. Operation without internet is a future requirement.
- The chosen application stack is Next.js with a Convex backend. Vercel is being considered for hosting Next.js; deployment architecture is not yet agreed.
- The working tenancy design resolves verified hostnames in Next.js and passes the business ID explicitly to Convex. Backend wrappers scope data and enforce owner or private-link access independently of the supplied business ID. This is the current direction following the technical discussion; implementation and deployment details remain open.
- Custom-domain connections are required at launch on eligible higher tiers. Platform subdomains are available on every plan. The connection flow and primary address rules remain open.
- Launch domain support connects domains businesses already own. Selling domains is deferred.
- Basic dashboard access is owner-only. Both higher tiers include restricted employee access for operations such as sales, orders, appointments and payment recording. Owners retain control of financial reports, refunds, website editing, billing and settings. Being listed as bookable staff grants no dashboard access.
- During onboarding, owners can select any combination of selling products, accepting appointments and collecting inquiries. Tailor setup steps and the initial dashboard to these choices. Owners can skip nonessential setup and enable more capabilities later.
- Show only dashboard information relevant to the business's enabled features and actual work. Prioritize items requiring owner action. Consider online and in-person operations together throughout product design, including phone bookings, walk-ins and payments made at the business.
- Report order value, payments collected, outstanding amounts and refunds separately. Clearly identify which channels a figure covers. The dashboard cannot report unrecorded shop sales as zero or claim to show total business income when it only has partial data.
- Track where each sale or appointment originated separately from how the customer paid. A website order paid in cash at pickup still originated on the website. A walk-in paid by UPI still originated in person. Owners can view combined results or filter by source and payment method where data is available.
- Include basic website traffic and conversion analytics with optional external analytics integrations. PostHog and Google Analytics are examples. Exact providers and metrics remain open.
- Each business has a customer directory that brings together related orders, appointments, inquiries and spending across the channels it records. Visitors still have no accounts. Avoid combining different people solely because they share a phone number.
- Owners can add customers manually and import existing customer lists from spreadsheets, including people who have never used the website.
- Provide a filterable chronological activity feed across enabled features. Owners can review recent changes separately from work that still needs attention.
- Owners use the full dashboard on desktop. The mobile dashboard prioritizes a business overview and analytics, with access to orders, appointments and form submissions. Owners can accept or reject orders, update order status, adjust individual stock quantities and make limited availability changes. Mobile supports site preview. Website editing, bulk inventory management and advanced configuration are desktop tasks.
- All customer-facing templates prioritize browsing, shopping, form submission and booking on phones while supporting desktop layouts.
- A retailer must be able to start without completing payment-gateway onboarding.
- Retailers on eligible higher tiers who complete their gateway's onboarding and KYC can connect it and accept website payments.
- Razorpay is the tentative first gateway. Only a limited set of gateways is intended.
- WhatsApp is the initial route for retailers without a connected gateway. The platform saves a pending order request before opening WhatsApp with a reference and cart summary. Opening WhatsApp does not reserve stock.
- Basic tracks quantities explicitly allocated to online sales. Retailers maintain these quantities. Both higher tiers use unified shop and website inventory.
- Stock movement history covers opening quantities, sales, restocks, returns, damage and manual corrections. Basic tracks movements in the online allocation only. Both higher tiers include shop and website movements.
- The initial market is retailers in India selling domestically in INR.
- Onboarding must make entering the entire online assortment easy. Publishing one product is insufficient as the onboarding success criterion. No time target for a complete assortment has been agreed.
- Onboarding must accommodate both clean spreadsheet imports and retailers entering details manually from informal records and phone photos.
- Retailers can group photos, apply shared product details in bulk, and edit exceptions. Imported or incomplete items remain drafts until reviewed; photo upload alone does not create sellable stock.
- Repeat spreadsheet imports update matched products instead of silently creating duplicates or adding the same stock again. Preview additions, updates, and unmatched rows. Imported stock is an explicitly reviewed count allocated to online sales, with existing orders and reservations protected; matching identifiers and conflict handling still need definition.
- The pilot prioritizes businesses with existing customers. It includes hands-on onboarding with real retailer assortments, covering both spreadsheet and informal-record workflows. Measure owner time, corrections, and assistance before setting a self-service target.
- Basic and the free trial use self-service onboarding. Higher paid tiers include initial setup assistance. Platform support can prepare draft catalogs, website content and service settings through a separate internal workflow. Only the owner can authorize publication. Ongoing managed services such as routine catalog maintenance and website updates are outside launch scope.
- Pilot evaluation also covers fulfilled orders or attended appointments, repeat use by the owner, and whether the business accepts an actual subscription offer.
- Products group size-and-color variants. Each variant has its own stock quantity, with a shared product price and optional variant price overrides.
- Retailers accept WhatsApp order requests in the dashboard. Acceptance checks availability and commits stock; payment arranged through WhatsApp is recorded separately. Pending requests can compete for the same stock, but acceptance cannot commit the same unit twice.
- Retailers arrange delivery themselves. The first release supports store pickup and retailer-arranged delivery, with explicit charges or delivery quoted before confirmation for WhatsApp requests.
- Handling delivery is not currently intended for later releases either. The founder considers existing delivery services adequate; this is a product premise, not independently validated research.
- Retailers can set a standard delivery fee. Inside-coverage delivery can proceed automatically; outside-coverage delivery requires retailer approval and any revised fee must be agreed before payment. WhatsApp orders still require retailer acceptance before stock is committed, including inside the delivery zone; automatic delivery approval does not itself accept the order.
- WhatsApp and gateway checkout use the same order system, with payment tracked separately. The website saves the WhatsApp request before opening the conversation, so the request exists even if no message is sent. Retailers manually record payment received outside the gateway and update fulfillment in the dashboard.
- Gateway checkout temporarily reserves stock when payment begins, commits it on successful payment, and releases it on payment failure or reservation expiry. Adding items to a cart does not reserve stock. Reservation duration remains open.
- If payment success arrives after a stock or appointment hold expires, recheck and atomically secure availability before confirmation. If unavailable, record payment received with owner action required and notify the parties for resolution or an owner-approved refund. Do not oversell or overbook.
- Merchandise returns are owner-managed initially. The owner handles the return, approves any refund, and explicitly restores sellable quantities to online stock. Refunds do not automatically restock merchandise. A shopper-facing returns portal is deferred.

## Service-business scope

- Service-business websites with user-built forms are required in the first release.
- Built-in appointments are included in Basic. Under the revised plan rules, full online prepayment at launch requires a higher tier and a connected supported gateway. A business can still charge for the service in person. Deposits and partial payments are deferred. Prices and refund rules remain open.
- Salons are the reference customer for designing appointment workflows, not a restriction on who can buy or use them. Other service businesses can use the same model wherever it fits, without a salon-specific product or eligibility rule.
- Two appointment models are required: staff-based scheduling, where a visitor can choose an eligible staff member or any available staff member, and capacity-based scheduling, where the business exposes a number of available appointments per slot without staff selection. For example, a business could offer four appointments per half-hour slot.
- Each business chooses one scheduling model initially. Capacity mode must work without staff records; mixing both against the same workforce is deferred.
- Each booking covers one visitor receiving one listed service. A business may list a fixed-duration, fixed-price combined service, but visitor-created service combinations and multi-person bookings are deferred.
- Each service has a fixed owner-set duration. A business-wide default simplifies setup, with per-service overrides. Visitors cannot choose an arbitrary duration.
- Owners configure an after-appointment buffer, using a business-wide default and per-service overrides. The buffer protects staff time or pool capacity without extending the visitor-facing service duration. A separate before-buffer is deferred.
- Start-time spacing is independently configurable by the business. Candidate starts are filtered by hours, appointments, payment holds, and after-buffers.
- Owners configure business-wide minimum booking notice and a rolling future-booking horizon, separately from visitor cancellation/rescheduling cutoffs.
- Capacity mode uses one shared pool across services. Capacity limits concurrent appointments throughout their service and after-buffer intervals, including active payment holds; it is not merely a quota of appointment starts per slot.
- In staff-based scheduling, staff have availability and eligible services, and overlapping protected intervals for the same staff member are prevented. Shared equipment and group bookings are deferred. Capacity scheduling uses the shared pool without requiring staff assignments.
- The first release includes manual entry of phone and in-person bookings, working hours, breaks, and time-off blocks so website availability reflects those commitments.
- Owners can record payments collected directly against appointments, including cash and UPI, regardless of booking source or gateway connection. Track completed appointments, cancellations and no-shows independently of payment status.
- Free appointments confirm immediately when booked. Paid appointments temporarily hold the relevant staff time or slot capacity during payment, confirm on successful payment, and release the hold on failure or expiry. Hold duration remains open.
- Visitors may move a prepaid appointment to another available time for the same service without paying again, subject to the rescheduling cutoff. Claim the destination and release the original together; preserve the original if moving fails. Changing services requires contacting the business initially.
- Changes to duration, buffers, price, hours, or capacity apply prospectively without silently rewriting, moving, or cancelling confirmed appointments. Preserve booked details and flag conflicts for explicit owner resolution.
- Visitors do not need to verify their phone number before a free appointment is confirmed. No OTP/phone-verification step is required for that booking flow.
- Cancellation and refund are separate actions. Refund initiation requires owner approval in the first release; cancellation eligibility, disclosed refund policy, and refund completion/status still need detailed rules.
- Retail and service capabilities are logically separate but can live on the same domain. Shared navigation, checkout boundaries, and operational relationships remain open.
- Shoppers and service visitors have no accounts. Orders, form submissions, and appointment bookings must work without account creation; optional visitor accounts are not planned.
- Visitors access orders and appointments through private links. Shoppers can view orders and request cancellation; appointment visitors can cancel or reschedule directly within business-configured rules. Link delivery, recovery, and specific appointment change rules remain open.
- Block visitor cancellation after the configured cutoff. The visitor contacts the business afterward. Financial consequences of a no-show remain open.
- Visitor communication is phone-first, with WhatsApp and direct business calls as expected channels. Email may be optional but must not be required or the default assumption for appointment notifications. Automated delivery and private-link recovery channels remain to be chosen.
- Confirmed appointments and orders remain valid if notification delivery fails. Show confirmation and a private link on-screen, track notification status separately, and flag failures in the owner dashboard for follow-up.
- The founder will separately evaluate the proposed pool of platform-owned WhatsApp numbers and shared message templates. The research questions below belong to that work.
- The first form builder collects inquiries and information through text, choice, date, and required fields, with submissions reviewed in the business dashboard. Form date fields do not reserve appointments. Conditional branching, calculated fields, and file uploads are deferred.

## Details for specification and later releases

- Catalog volume, spreadsheet mapping, photo grouping details, and the definition of a publishable product.
- Expiry, cancellation, and payment rules for order requests and gateway checkout.
- Delivery coverage configuration.
- Template designs, section types, and a measurable definition of frictionless onboarding.
- Appointment confirmation, cancellation and rescheduling rules, and form field details.
- Default notice/horizon and hold durations, exact visitor change cutoffs, protected-time boundaries, and presentation of owner-resolved conflicts.
- Gateway-enabled appointment payments and custom-domain onboarding for the higher tiers.
- After the pilot, settle the remaining differences between the two higher tiers, exact Professional trial usage caps and notification allowance.
- Merchandise refund/return status details, upgrade boundaries, subscription price and limits require further discussion.

## Research informing pending decisions

See [custom domains and WhatsApp notifications](research/domains-and-notifications.md) for sourced findings and the distinction between vendor capabilities and proposed architecture.

See [Cal.com scheduling research](research/calcom-scheduling-model.md) for fixed duration, start intervals, buffers, availability, seats, and payment reservations. Cal.com separates duration from start spacing and buffers. Its seats represent attendees in a shared session, not our independent cross-service appointment pool. The founder accepted per-service owner-set durations, after-buffers, independent start spacing, and one concurrent capacity pool across services.

- Customer-facing domains on Vercel can share a Convex backend endpoint. Custom frontend domains do not require a separate Convex domain or deployment for each business.
- Automated WhatsApp notifications are separate from the shopper-initiated chat handoff. They introduce sender onboarding, recipient consent, template requirements, and delivery-status handling.
- The WhatsApp sender model, provider arrangement, notification costs, and phone-only fallback remain undecided. Mandatory merchant sender onboarding could conflict with the day-one launch goal.
- Follow-up [shared-sender research](research/shared-whatsapp-senders.md) found technical support for template variables and account-scoped template reuse, but no explicit public authorization of the exact multi-merchant platform-owned sender model. A clearly identified platform booking/order service is a plausible interpretation requiring confirmation from Meta or a chosen provider.
- Shared-sender replies reach the platform integration rather than the merchant's existing WhatsApp inbox. Reply handling and platform identity/consent are unresolved product requirements. A sender pool does not establish independent capacity or reputation for every business, and template approval alone does not settle the account arrangement.
- Normal browser-to-Convex queries and mutations bypass the Next.js proxy. Tenant context must be passed explicitly, and backend access checks remain necessary; routing context alone cannot authorize private operations. See the research note for the current API evidence and proposed patterns.
