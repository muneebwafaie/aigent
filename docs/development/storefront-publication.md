# Storefront publication (#6)

An owner can reserve a platform website address, save a minimal website draft, preview the saved draft privately, and publish it from the dashboard. The public website shows a title, description and contact details. Saving another draft leaves the last publication live until the owner publishes again. Branding, section editing and real image uploads are documented in [website editor](website-editor.md); layout compatibility and Basic publication eligibility are documented in [template selection](website-templates.md).

## Local configuration

The actual platform domain and DNS configuration remain pending for hosted preparation (#7). No deployment or DNS changes are part of this slice. For local development, run the existing owner workspace setup and configure these non-secret Convex environment variables before synchronization:

```sh
npx convex env set PLATFORM_HOSTNAME_SUFFIX localhost
npx convex env set OWNER_HOSTNAME localhost
```

Set Next.js `OWNER_ORIGIN=http://localhost:3000` (the development default). Open the owner dashboard on that origin. A saved address such as `asha.localhost` opens at `http://asha.localhost:3000/`. Chromium resolves `.localhost` to loopback; environments that do not support it need local hostname resolution. Ports and protocols are not stored in the registry. The dashboard builds website links from the configured owner origin's protocol and port.

For a future hosted environment, configure Convex `PLATFORM_HOSTNAME_SUFFIX` to the platform's shop hostname suffix and `OWNER_HOSTNAME` to the hostname in Next.js `OWNER_ORIGIN`. Use the approved platform-controlled HTTPS origin, domain and DNS arrangement. These settings select platform subdomains only; no browser endpoint connects a custom domain.

For the authorized isolated hosted #6 review, two fixed free Vercel aliases are prepared as exact business-bound exceptions; unassigned businesses retain the `.invalid` fallback. Their deployment/ownership guards, limitations and verification steps are in [hosted preview](hosted-preview.md#fixed-free-aliases-for-6-review). Never configure `vercel.app` as the platform suffix or add public aliases to owner auth origins.

## Address and publication boundaries

The hostname registry stores normalized DNS hostnames mapped to stable business IDs. It does not derive business IDs from subdomain labels. Case, a final DNS dot and numeric request ports normalize to the same registry key. Address claims require one ASCII DNS label beneath the configured suffix. The suffix itself, configured owner hostname, and platform labels including `dashboard` and `login` are reserved. The indexed lookup and claim occur in one serializable Convex mutation, including when two owners race for the same address.

Changing an address is an explicit owner action. It immediately moves an existing publication to the new address and releases the old address, preserving the business ID, membership and saved content. Before the first publication, a reserved address returns 404. A storefront address never grants access to the owner dashboard or a private draft.

The Next.js root server entry reads the ingress `Host` header. Forwarded-host and business-context headers are not used to select a business. Unknown or unpublished hosts return 404. Owner authentication retains its separate configured origin and Clerk provider; storefronts do not load Clerk.

Convex exposes an explicit projection of the last published content. Drafts, operator provisioning keys, memberships and private workspace metadata are excluded. All private website operations independently require the active owner membership for the supplied business ID. There is no public publication or draft-preview token.

## Reactive storefront and caching

One uncached hostname lookup supplies the public snapshot and business ID to the server render. Only that published snapshot crosses into the storefront client context. The public query hook sends both business ID and hostname directly to Convex on every subscription. Convex checks that the registered hostname still belongs to that business and returns only its published snapshot. Later owner publication updates an open storefront without refreshing the document. Moving an address invalidates its previous reactive result.

The hostname-dependent root render uses Next.js request-time headers and Convex's `fetchQuery` with its built-in `no-store` fetch policy. Root and owner HTTP responses use `private, no-store`; no shared HTML/data cache or cross-business invalidation tag is introduced. Reactive Convex query keys include the explicit business ID and normalized hostname. The provider is keyed by both values.

## Verification

Run the isolated real Clerk/Convex application suite under the shared local-port lock:

```sh
flock /tmp/aigent-local-e2e.lock npm run test:e2e
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e
npm run typecheck
npm run build
```

The existing harness pins the approved Clerk development instance, creates dedicated temporary identities and business data, and cleans up its own resources. It configures the hostname settings only on its fresh loopback Convex instance and copies generated API types back to the checkout. Tests exercise the actual owner dashboard, anonymous storefront and direct Convex public interfaces; they do not substitute authentication or persistence.

`E2E_PRODUCTION=1` runs the same isolated workflows against an optimized Next.js build and `next start`, so alternating-host checks also exercise production rendering and cache behavior. It still uses only the pinned development Clerk instance and temporary local Convex deployment.

On 2026-12-27, after merging the customer-records integration tip, the complete production-mode suite passed all 30 checks (including Clerk setup), and TypeScript checking and the optimized build passed. The five storefront scenarios cover saved/reloaded drafts and private preview; an unpublished reserved address returning 404; actual browser-to-Convex business arguments and publication updates in the same document; normalized/reserved/competing address claims; alternating A/B hosts with forged context headers; published-only HTML and API projections; address moves invalidating the old subscription without changing business membership; mobile layout; and anonymous, unrelated, cross-business and revoked-owner denial for every private website operation. The existing owner authentication/session and nine customer-record journeys also passed.

The draft form and publication controls were observed failing before implementation. A repeated claim of the same normalized hostname then exposed a stale address field; that failing workflow was fixed and rechecked. Additional isolation and authorization checks use the public application/API boundary. No component, database-table or auth-bypass tests were added. Local #6 behavior has no remaining manual acceptance gate; actual platform domain/DNS and hosted configuration remain #7.
