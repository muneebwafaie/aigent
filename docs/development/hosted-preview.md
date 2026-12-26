# Isolated hosted owner review (#7)

This implements the authorized initial review on a Vercel-assigned URL. It does **not** complete #7 or activate production. The actual resources, latest deployment URL and environment are recorded in [the deployment manifest](../../deployment/preview.json). Open that exact origin's `/sign-in` or `/dashboard`; the owner entry is not the storefront root `/`.

## Resource boundary

The existing owned domain serves legacy Aigent and must remain live until the replacement is complete and the owner explicitly approves cutover. Its Vercel project/deployments, domain assignments, DNS, databases and auth configuration were not changed. A resource named `aigent` is not a deployment target by implication.

The replacement uses newly created `aigent-next-preview` projects: Vercel project `prj_rVUYjKCyqf6ZMzl1VulWZgLUC8vy` in `muneeb-wafaies-projects` (`team_BDwViNdBAXzGUUdQvZXmNdD8`, existing Hobby plan), and Convex `muneebwafaie0:aigent-next-preview:dev/hosted-review`, deployment `strong-orca-807` in US East. The new Vercel project's default Vercel SSO deployment protection was disabled only on this new resource so review can reach the application's real Clerk login. Clerk/Convex continue to enforce owner authentication/authorization; no Vercel bypass secret is distributed. No production data was copied and no service account, paid plan or integration was added. The only reused authentication resource is the explicitly approved existing Clerk **development** instance, pinned in the manifest and verified through its Backend API before obtaining test identities.

Vercel forcibly makes a new project's **first** deployment production even when the CLI requests `--target preview`. The first attempt, `dpl_GMPSLWx2KwCSGKMe7WuYk3fheSnk`, failed at our preview-only build guard (`This configuration builds only the isolated Vercel preview.`). No application activated. Production credentials were never configured. Keep this failed record: even a failed deployment counts as the first deployment; deleting every deployment makes Vercel apply that rule again. Subsequent deployment metadata is independently checked for the exact project ID and a nonproduction target. See [Vercel's documented first-deployment behavior](https://vercel.com/docs/deployments/environments#first-deployment).

## Matching environments and callbacks

| Layer | Review configuration |
| --- | --- |
| Frontend | Vercel Preview only; exact `VERCEL_URL` HTTPS origin, never a request-header-derived origin |
| Owner origin | `https://` plus this deployment's Vercel-provided hostname, enabled only by `AIGENT_ASSIGNED_PREVIEW=1` and `VERCEL_ENV=preview`; explicit `OWNER_ORIGIN`, if supplied, must match exactly |
| Backend | `NEXT_PUBLIC_CONVEX_URL=https://strong-orca-807.convex.cloud`; development only, isolated data |
| Backend authority | `OWNER_HOSTNAME` set to the exact assigned deployment hostname |
| Auth | Approved Clerk development instance `ins_3Ny3BKlM66vGGBbdL6xerEK1Fp7`, issuer `https://regular-guppy-8581.clerk.accounts.dev`, JWT audience `convex` |
| Clerk pages | `/sign-in`, `/sign-up`; return to validated same-origin workspace paths; sign-out to `/sign-in` |
| JWT authorized parties | The exact owner origin, through the existing Clerk middleware option; no `*.vercel.app` allowlist |
| Storefront hostname suffix | `preview-storefront.invalid`, intentionally unresolvable; no hosted tenant publication claim |

The build guard checks project/account IDs, preview environment, HTTPS assigned hostname, development key prefixes/issuer and the exact isolated Convex URL. It rejects provider administration keys in the frontend environment and public secret/admin/token variables. Clerk's secret is encrypted and server-only in the preview project; its publishable key and the Convex public URL are intentionally bundled by Next.js. Convex deployment/admin credentials remain in operator CLI authentication, never in Vercel or browser artifacts. Build/runtime configuration uses the same exact deployment authority. Another deployment's URL is not automatically an owner login alias.

The approved development Clerk application's Google/email configuration and Convex JWT template remain unchanged. Development shared Google OAuth credentials are for review, not proof of release callback readiness. On the exact hosted origin, verify Google consent and real-inbox email delivery with a controlled development identity; do not share credentials or verification codes. For release, configure/verify the separately approved production Clerk instance, production Google redirect URI shown by Clerk, exact authorized origins/redirects, issuer/audience and independently isolated production Convex/frontend credentials. Do not derive or guess a production Google callback from this preview URL.

## Provision a human review workspace

Automated smoke identities and businesses are removed after each run. A human can sign in on the assigned URL with the approved development application; an identity without a membership correctly sees “No workspace connected.” To review the dashboard, verify that person’s exact Clerk development subject in trusted Clerk administration, then provision a synthetic review business only on the explicit isolated backend:

```sh
npx convex run operators:provision '{"provisioningKey":"human-hosted-review-reference","name":"Hosted review business","issuer":"https://regular-guppy-8581.clerk.accounts.dev","subject":"VERIFIED-DEVELOPMENT-CLERK-USER-ID"}' --deployment muneebwafaie0:aigent-next-preview:dev/hosted-review
```

Record the returned stable business ID and open `/dashboard/BUSINESS-ID` on the manifest’s exact owner origin. Do not infer membership from the CLI account email, rebind another person’s workspace, or provision production. This is review setup, not a new acceptance gate for journeys already covered by the automated application checks. Use only synthetic data until release preparation is complete.

## Repeatable deployment and verification

Authenticate provider CLIs as the owner if not already authenticated. A user-only login/code/token must be supplied privately through T3 `request_secret`, not pasted in chat or CLI arguments. Existing CLI authentication is sufficient; scripts do not start login or change account selection.

```sh
npm ci
# Path to the authenticated CLI's JavaScript entrypoint, not a token:
export AIGENT_VERCEL_CLI=/absolute/path/to/vercel/dist/vc.js
npm run deploy:preview
# Inspect readiness in the new project's Vercel deployment view, then:
npm run smoke:preview
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e
npm run typecheck
```

`deploy:preview` accepts no project, production or domain overrides. It verifies the pinned project and requires the failed bootstrap record to exist. It stages source in a temporary directory, excluding env files, local state, provider links and Git history. It synchronizes only the named cloud **development** backend, obtains Clerk development keys through the authenticated CLI in memory, checks instance identity, passes preview env values via stdin to the authenticated Vercel API, and deploys with `--target preview`. Provider keys are never shell arguments. The command checks actual deployment target/project before writing its assigned URL to the manifest and matching `OWNER_HOSTNAME` to it. Temporary source is deleted afterwards. It does not link a repository for automatic production deployments, promote, attach a domain, or modify DNS.

`vercel.preview.json` is copied to the staged deployment as `vercel.json`. Its guarded build refuses production; ordinary local `npm run build` remains available. Deploy from a reviewed commit, commit the resulting non-secret manifest/evidence separately, and record whether the uploaded source had uncommitted edits. A newly deployed frontend shares this preview's dev data/backend; backend schema/function changes must remain backward compatible with the prior review deployment or be rolled back together.

`smoke:preview` verifies the exact deployment is READY and nonproduction, creates two unique development email-code identities and synthetic businesses, and uses independent real browser sessions. It checks exact-origin protected navigation, code login, authorized business access, persisted edits, two-way direct Convex cross-business denial, owner publication, published-only public projections, private subsequent drafts and sign-out. This uses Clerk's reserved test email/code and **does not prove Google OAuth or inbox delivery**. The script deletes its synthetic businesses/website/hostname/capability data through an operator-only function confined to this exact review backend, deletes its own Clerk users, and closes browsers/temp files. Unexpected customer/import/media/inquiry data causes cleanup to refuse and report the exact synthetic business ID for operator review. No screenshots/traces/session artifacts are saved.

The full local suite remains the approved application seam using fresh accountless loopback Convex data and temporary Clerk development users. The lock does not authorize stopping an unrelated server. If port 3000 is occupied, coordinate with its owner and rerun after release. Do not reuse that server or cancel a passing run merely because the integration branch advanced.

## Hostnames and remaining acceptance

Vercel controls DNS and HTTPS certificates for the exact generated `vercel.app` deployment URL. This does not grant control of the `vercel.app` namespace or DNS/certificates for `business.project.vercel.app`. Vercel's multi-tenant preview URL prefixes require a custom deployment suffix and **do not work with the default `.vercel.app` suffix**. No arbitrary wildcard host has been configured. See [generated URLs](https://vercel.com/docs/deployments/generated-urls), [multi-tenant preview URL limits](https://vercel.com/docs/platforms/multi-tenant-platforms/preview-url-prefixes), and [domain configuration](https://vercel.com/docs/domains/working-with-domains/add-a-domain).

The hostname-to-stable-business registry, publication snapshots, authorization and hostname-specific reactive subscriptions are preserved. Owner publication can be reviewed in the dashboard and real Convex public interface. `.invalid` addresses are explicitly labeled as unavailable in the owner UI. No path-based tenant replacement or per-business Vercel project architecture was introduced. Opening a published storefront on a real tenant HTTPS hostname, alternating actual hosted business hosts, CDN/certificate routing, and tenant-host browser isolation remain **unverified**.

Before #7 acceptance: approve a platform-controlled suffix and its DNS operator/certificate/wildcard arrangement without disturbing the legacy domain; verify actual HTTPS tenant publication and cache isolation; configure and verify production social auth/callbacks and environment isolation; exercise data restoration; review the hosted change; and obtain explicit approval for production activation/domain cutover. Initial hosted review may proceed without those release claims.

## Errors, rollback and recovery

Observe frontend build/runtime failures in the **new project's** Vercel deployment Build Logs and Runtime Logs; use its deployment/request ID and timestamp to correlate. Observe auth events in the approved Clerk development instance's Application Logs, and function/auth/schema failures in [this backend's Convex dashboard](https://dashboard.convex.dev/t/muneebwafaie0/aigent-next-preview/strong-orca-807). Logs and exports may contain business data: retain privately and redact keys, cookies, JWTs, verification codes and private links before sharing. Scripts withhold raw provider errors and never print env files or full process arguments.

For frontend rollback, reopen the recorded prior READY **preview deployment's immutable URL** and update the review manifest/reference accordingly; set only the isolated backend's `OWNER_HOSTNAME` back to that exact URL if necessary. Do not use production rollback/promotion, domain aliases or `--prod`. Old preview deployment code keeps its own exact owner origin. If backend changes are incompatible, first redeploy its reviewed compatible commit to this named dev deployment using `convex dev --once --env-file` with a newly created selector containing only `CONVEX_DEPLOYMENT=dev:strong-orca-807`, or deploy a corrected compatible preview. Frontend rollback does not undo backend writes, schema changes or auth configuration.

Before a risky backend/schema change, export this exact development deployment to a private directory outside the repository (restrict directory/file permissions):

```sh
npx convex export --deployment muneebwafaie0:aigent-next-preview:dev/hosted-review --include-file-storage --path /private/operator-backups/aigent-preview.zip
```

Record backup time, deployment ID, compatible schema/code commit and file-storage inclusion in the private operator record. An export contains database IDs and references; do not commit/upload it as source. Restore first to a **new isolated development or local recovery deployment**, using the matching schema and an explicitly verified recovery selector: `npx convex import --deployment VERIFIED-ISOLATED-RECOVERY-REFERENCE /private/operator-backups/aigent-preview.zip`. Never select the legacy backend or production, and do not rely on a checkout’s default deployment. Verify restored business IDs/memberships, draft/live snapshots, hostname mappings, customer links and image access through the application. ZIP restore preserves `_id`/references; include file storage for images. Stop review writes and take a fresh backup before any deliberate in-place restore; `--replace` overwrites tables included in the archive and is a data-loss operation, requiring explicit operator approval. Recheck auth environment separately: database export is not a Clerk/config/code backup. No restore into a live/legacy backend has been performed or authorized. A successful restore drill and backup retention policy remain release criteria before real customer data is admitted.

## Verification record

The committed-source preview recorded in the manifest is READY with Vercel target `null` (Preview), the exact expected project ID, and only Preview-scoped environment variables. Its real hosted smoke passed after synchronizing the test harness with the successful `prepare_first_factor` response, matching the existing auth suite’s email-code flow. Cleanup removed its synthetic businesses and development identities. An independent housekeeping check after the earlier successful smoke found zero matching businesses/users; the script’s final cleanup also completed without errors on the committed preview.

The preview build guard passed a matching configuration and rejected production target, wrong project, wrong backend, mismatched owner origin, a production auth key, and a public administration credential. TypeScript checking passed. The cloud optimized Next.js build passed. After merging integration `1c296bee40e82ea61a5ce282498ce367f1ffc8d2`, `E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e` passed all **53 checks** in 11.3 minutes, including forms, templates, media, imports, customers, owner sessions and storefront isolation. Its optimized Next.js build passed. The runner completed cleanup successfully; its own local backend/Next processes stopped and `/tmp/aigent-e2e-Tf4He3` was removed. The earlier port conflict was resolved by the parent before the queued run started; no unrelated runner was stopped.
