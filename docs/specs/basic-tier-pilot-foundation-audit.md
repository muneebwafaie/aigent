# Foundation audit and proposed ticket revision

Status: foundation revision approved and incorporated into the 29 published pilot tickets on 2026-12-23. The parent specification content was preserved. The user confirmed that employee access and custom domains remain higher-tier features while their groundwork is included in the pilot.

## What was covered and what was missing

The original first ticket covered owner login, provisioning, business isolation, hostname routing, publication, and a test harness. This concealed too much implementation work behind one acceptance criterion. Social login was not explicitly required, deployment was not assigned, and the supporting identity/domain models were underspecified.

The current user clarification makes social login explicit. Clerk is the recommended candidate rather than an already selected or provisioned service. Google is a proposed first social provider; the exact enabled provider list remains to be agreed. Platform visitors still do not create accounts.

Employee dashboard access and custom domains were deliberately excluded from the Basic pilot in the final discovery. They are still required for the higher tiers before full public launch. Their supporting architecture belongs in the initial design; their full user workflows need explicit later tickets unless the user moves them into the pilot. The parent Basic spec must not be silently expanded.

## Replace the original first ticket with three complete slices

### F1. Sign in socially to a provisioned business workspace

**Blocked by:** None.

**Delivers:** An operator provisions a pilot business; its owner signs in through the configured social provider and reaches an authorized workspace.

- [ ] Establish Next.js, Convex, and an auth integration through a working owner journey, not disconnected setup tasks. Evaluate Clerk as the proposed provider and record the chosen provider and enabled social connections before implementation.
- [ ] Keep owner sign-in/dashboard on a platform-controlled hostname. Include sign-out, session failure/expiry handling, return navigation, and the configured provider's account-recovery path.
- [ ] Keep business identity separate from user identity. Represent a user's business membership and owner permission explicitly so later employee memberships do not require replacing a single-owner-only identity model.
- [ ] If using Clerk Organizations, map the provider organization to the application's stable business ID. Define the authoritative membership source and how changes reach Convex; do not maintain two uncoordinated permission sources or trust a browser-supplied organization ID.
- [ ] Convex verifies identity and membership/permission for private reads and mutations independently of Next.js route protection. A business selector or hostname does not authorize access.
- [ ] Basic enables the owner membership only. Successful social login by an unrelated person does not grant a workspace or permission to create an unprovisioned pilot business.
- [ ] A black-box test signs into isolated businesses, demonstrates authorized access, and rejects cross-business access. Establish controlled test identities without using production users.

### F2. Publish and resolve the correct business website by hostname

**Blocked by:** F1.

**Delivers:** An owner publishes a minimal website; registered platform subdomains render the corresponding business while unknown hosts and private drafts stay inaccessible.

- [ ] Use one normalized, unique hostname-to-business registry instead of making the business ID depend on parsing a shop slug. Platform subdomains are the first active entries; custom-domain entries can be introduced later through the same lookup.
- [ ] Resolve the trusted request hostname in Next.js, using proxy or server entry points appropriate to the selected Next.js version. Reject unknown hosts and ignore untrusted incoming business-context headers.
- [ ] Pass business context explicitly to direct Convex calls. Backend functions validate ownership of referenced records; public functions expose published information only.
- [ ] Make all tenant-dependent cache keys and invalidation business/hostname-aware. Test alternating requests for two businesses so one website's content never appears under the other hostname.
- [ ] Reserve platform dashboard/login hosts and reject conflicting shop hostnames. Preserve the distinction between storefront address and authenticated business membership.
- [ ] Owner preview and publication remain separate. No custom-domain onboarding or social login on every storefront domain is required for this slice.

### F3. Deploy and verify the hosted owner-to-storefront journey

**Blocked by:** F2.

**Delivers:** A provisioned pilot owner signs in, publishes, and opens the correct HTTPS storefront in a deployed environment backed by the matching Convex deployment.

- [ ] Confirm the hosting choice before implementation. Vercel is recommended for this design, not an existing approved deployment. Document the actual platform domain and wildcard/subdomain DNS/certificate arrangement, including who controls its DNS.
- [ ] Separate development/test data and credentials from production. Configure matching frontend, Convex, and auth environments and actual production social-provider callbacks; a development-only login configuration is insufficient.
- [ ] Establish repeatable build/deploy checks and a smoke test of login, authorized workspace access, and hostname-specific publication. The test environment does not share production customer data.
- [ ] Keep provider administration credentials server-side and record where release errors are observable. Record a usable rollback and data-recovery procedure appropriate to the selected services without building a new operations product.
- [ ] Review hosted changes before production activation. This ticket specifies future deployment work; this audit does not create service accounts, deploy, or alter DNS.

F1–F3 replace proposal ticket 1. Existing customer-record work can start after F1; website editor and capability/publication workflows use F2. F3 depends only on the minimal published site, and need not block local catalog/scheduling/form implementation. F3 is a gate for admitting real pilot businesses. The revised 29-ticket breakdown adopts these as tickets 1–3 and updates the dependency graph. The overall breakdown was approved and published; the published issue index maps proposal numbers to GitHub issues.

## Supporting work assigned to existing slices

| Groundwork | Where it belongs | Acceptance detail to add |
| --- | --- | --- |
| Image storage and serving | Product preparation and section customization | Persist actual uploads; authorize upload/update/delete by business; distinguish public published media from private drafts; make image rendering work on the deployed frontend. Convex storage is a candidate, not an additional required vendor. |
| Private management links | First saved order and first booking | Define record/action scope, invalid/revoked-link handling, and owner reissue behavior; protect link secrets from logs and analytics. No accountless access by reference number. Automated phone delivery/recovery remains separate research. |
| Permissions and tier eligibility | F1 and every capability slice | Centralize backend checks so Basic owner access and publication eligibility are enforced consistently. Later employees inherit explicit permissions; hiding UI is insufficient. |
| Scheduling time and money | First booking and first external payment | Persist a business time zone, define local-time cutoffs/boundaries, and use deterministic clock tests. Use explicit INR monetary precision and stable commercial details rather than floating-point arithmetic or mutable catalog lookups. |
| Duplicate/concurrent actions | Request acceptance, booking, rescheduling, imports, and refunds | Repeated clicks/retries do not double-commit quantities, duplicate receipts/refunds, or lose appointments. Verify with concurrent sessions and persisted outcomes. |
| File imports | Product and customer import slices | Define supported formats and practical limits, preview invalid rows, and handle ambiguous identities without silently applying corrupt changes. |
| Operations and recovery | F3 and individual upload/import slices | Document selected hosting/auth/backend configuration, observable failures, restore limitations, and practical file handling; avoid a separate horizontal monitoring platform. |
| Transactional notifications | Existing deferred research | Do not add a live provider prerequisite. Saved orders/bookings and on-screen links remain usable independently. |

These are additions to acceptance criteria for working features, not an instruction to build generic frameworks or speculative infrastructure.

## Explicit later feature slices unless moved into the pilot

### L1. Invite employees and enforce restricted business access

**Blocked by:** F1 and the implemented operational workflows employees can use.

**Delivers:** On an eligible tier, an owner invites an employee, assigns a supported role, and can change or revoke access. The employee signs in using the same identity system and can perform only permitted business actions.

- [ ] Model membership per business, not a global user role. Define and test an explicit owner/employee permission matrix.
- [ ] Cover invitation acceptance, rejected/expired invitations, member removal, role changes, business selection, and the behavior of already signed-in sessions after access changes.
- [ ] Initially permit operational order/appointment/payment work; retain owner control over financial reports, refunds, website editing, billing, and settings, as previously agreed.
- [ ] Enforce permissions in Convex including direct calls; unrelated business memberships cannot grant access. Staff listed for booking remain separate from employee dashboard access.
- [ ] Basic remains owner-only unless the release scope changes. Multiple customizable employee roles go beyond the previously agreed simple restricted employee role and need a permission decision.

### L2. Connect and activate a business-owned storefront domain

**Blocked by:** F2 and F3.

**Delivers:** An eligible owner enters an owned domain, follows provider-generated DNS instructions, sees verification and certificate status, and activates it to serve the existing business website.

- [ ] Add the hostname to the hosting project; show current traffic-routing DNS records and any separate ownership-verification challenge. Do not hardcode DNS targets from an example.
- [ ] Normalize domains, prevent competing claims, distinguish pending/verified/active/failed states, and activate only after required ownership, routing, and TLS checks succeed.
- [ ] Handle apex and www deliberately, choose a primary address/redirect, preserve the platform subdomain during setup, and support controlled removal/reassignment with cache invalidation.
- [ ] The existing hostname registry resolves the custom domain to the same business ID and published website. The frontend continues using the shared Convex backend.
- [ ] Exercise the provider API with test doubles plus a controlled hosted verification before pilot/public activation. No customer domain registration or purchase is included.
- [ ] Owner login remains centralized; attaching a storefront domain does not require creating a Clerk application or Convex deployment for that business. Clerk organization email-domain verification is a separate feature from storefront DNS/TLS onboarding.

## Current official references checked

- [Convex and Clerk integration](https://docs.convex.dev/auth/clerk)
- [Clerk social connections](https://clerk.com/docs/guides/configure/auth-strategies/social-connections/overview)
- [Clerk organization roles and permissions](https://clerk.com/docs/guides/organizations/control-access/roles-and-permissions)
- [Vercel domain configuration](https://vercel.com/docs/platforms/multi-tenant-platforms/configuring-domains)
- [Vercel hostname routing](https://vercel.com/docs/platforms/multi-tenant-platforms/proxy-and-routing)
- [Convex deployment on Vercel](https://docs.convex.dev/production/hosting/vercel)
- [Convex file storage](https://docs.convex.dev/file-storage/overview)

Clerk/Vercel are recommendations supported by their integration capabilities, not commitments to a vendor plan, price, or hosting destination. No accounts, deployment, DNS, or GitHub parent changes are performed by this proposal.
