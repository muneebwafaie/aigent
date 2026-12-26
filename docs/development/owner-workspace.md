# Owner workspace (#5)

Clerk now authenticates the owner routes and Convex independently verifies their identity and business membership. A provisioned owner can select a business, open its dashboard, save its business name, and reload the persisted result. Unrelated accounts get no workspace and cannot provision one. On 2026-12-26, the user confirmed all requested manual Google and real-inbox email sign-in checks worked. Combined with the 16 passing isolated application checks, this completes ticket #5. The automated session helpers alone do not prove Google sign-in.

## Approved development target and actual configuration

The user selected the existing **aigent** Clerk application's development instance on 2026-12-25. No replacement or temporary claimable application was created. No claim URL or claim token is needed.

| Setting | Verified value |
| --- | --- |
| Application | `aigent` / `app_3Ny3BHjub8KvDNsrp56sEJ1ifl5` |
| Development instance | `ins_3Ny3BKlM66vGGBbdL6xerEK1Fp7` |
| Verified token issuer | `https://regular-guppy-8581.clerk.accounts.dev` (no trailing slash) |
| Google | Enabled and authenticatable, using Clerk's shared development OAuth credentials; Google email subaddresses are blocked by the existing setting |
| Email | Enabled for sign-up and sign-in; required and verified at sign-up; `email_code` is the sole verification/sign-in strategy |
| Password | Disabled and not required for new sign-ups; no password workflow is implemented |
| Clerk Organizations | Disabled; not an application permission source |
| Convex JWT template | `convex`, audience `convex`, lifetime 60 seconds, allowed clock skew 5 seconds; Clerk's signing keys |
| Session policy | Maximum lifetime 604800 seconds (7 days); inactivity expiry disabled; multiple concurrent accounts per browser disabled |

These values were pulled back through Clerk's configuration API after configuration. The template was created through its development Backend API. Disabling passwords does not erase an existing user's password; see Clerk's sign-in-options documentation. Production was not configured or changed. Vercel/domain work remains #7.

## Run locally

Requires Node 22+ for the development/test wrapper and the dependencies in the lockfile.

1. Run `npm ci`.
2. This checkout already has development keys in ignored `.env.local`, written by the Clerk CLI. On another machine, authenticate the Clerk CLI yourself if needed, then pull only the selected development instance:

   ```sh
   npx -y clerk@latest env pull --app app_3Ny3BHjub8KvDNsrp56sEJ1ifl5 --instance ins_3Ny3BKlM66vGGBbdL6xerEK1Fp7
   ```

   Keep `CLERK_SECRET_KEY` server-side and ignored. Do not rerun `clerk init` to create a replacement app, print keys into logs, or pull production keys for tests.
3. Run `npm run dev:backend`. With no linked Convex project, the installed CLI creates an accountless local deployment and adds its URLs to `.env.local`. Leave it running. On first setup, required issuer and hostname environment variables are missing; configure them in a second terminal, then allow the watcher to finish:

   ```sh
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://regular-guppy-8581.clerk.accounts.dev
   npx convex env set PLATFORM_HOSTNAME_SUFFIX localhost
   npx convex env set OWNER_HOSTNAME localhost
   ```

   `convex/convex.config.ts` declares the required variable; `convex/auth.config.ts` trusts that issuer and the `convex` audience. A missing issuer fails synchronization instead of accepting arbitrary tokens.
4. Run `npm run dev` and open `http://localhost:3000/sign-in`. `OWNER_ORIGIN` defaults to `http://localhost:3000` only in development. For another local port, set that exact origin. Every deployed environment must explicitly configure its platform-controlled HTTPS `OWNER_ORIGIN`, matching Clerk's callbacks and authorized parties. Storefront hosts cannot render the owner routes. HTTP origins are accepted only on loopback.
5. Sign in using a controlled development identity, then have the operator provision that verified identity as described below.

The installed Convex CLI supports plain `convex dev` for accountless local development; deprecated `--local` instructions are unnecessary. Local state stays in ignored `.convex/`. No cloud Convex deployment is created by these commands.

## Identity and authorization

Business IDs are stable Convex business IDs, independent of users, social-provider accounts and hostnames. Clerk supplies a verified `(issuer, subject)` pair. Convex owns the explicit, active, per-business owner membership. Bookable staff are not dashboard members. No email-domain matching, automatic workspace creation, Clerk Organization role, or browser-supplied business context grants owner permission.

Private queries and mutations use `convex/lib/access.ts` to check current membership for the supplied business ID. Unknown verified identities get an empty business list. Changing the URL or calling Convex directly does not bypass the check. Every future private operation must use this check and validate that referenced records belong to the authorized business.

Owner membership revocation is independent of the Clerk session. Reactive reads depend on membership records, so an operator's revocation removes the active workspace; subsequent reads and writes fail immediately. Pilot participation remains business metadata and does not itself revoke membership.

The Next.js proxy rejects owner routes on any other `Host`, ignores forwarded-host input for this decision, and uses the configured owner origin when building redirects. The owner route layout repeats the host check; dashboard pages also check the Clerk session. Clerk/Convex providers are confined to the owner route group, rather than loading identity UI on storefront pages. Owner responses are private and not cached.

Only `/dashboard`, a single business-ID dashboard path, its customer list/add/detail paths, and its inquiry form list/add/detail and private submission-detail paths are accepted as authentication return destinations. Sign-in/sign-up force those validated destinations, overriding redirect query input. Sign-out ends the Clerk browser session. A provider-ended session removes private UI and returns to sign-in; an unavailable Convex session offers explicit reconnection without losing the business destination. Google recovery and the existing account's verified-email code path are explained on sign-in. Account recovery never silently rebinds a membership to a different identity.

Clerk's form steps use its supported hash routing inside the owner sign-in/sign-up pages. This preserves the validated return query through email-code steps and avoids remounting the server-rendered page while a verification request is pending. Host/session checks still protect every server request, and Convex remains the permission boundary.

If initial token verification stays pending for ten seconds, the workspace replaces its connecting indicator with sign-in recovery. It does not mount private queries or show business details before Convex has verified authentication.

Clerk's bearer JWTs are short-lived signed tokens. A token already copied by another client can remain valid until its expiry after sign-out/provider revocation. Convex rejects it after expiry; application membership revocation is the immediate backend authorization control. Tests verify both behaviors without weakening signature checks or substituting identities.

## Manual pilot provisioning

Only deployment operators with Convex CLI access can invoke these internal functions. There is no browser-accessible provisioning endpoint. Confirm the selected deployment before every operator action. Never run test setup against production.

Verify the owner's exact Clerk user ID using trusted Clerk administration tools, and use the exact issuer above for this development instance. Do not bind an owner by a supplied email or an email domain. Once a user signs in with Google or a verified email, the Clerk user ID is the subject used by Convex.

```sh
npx convex run operators:provision '{"provisioningKey":"pilot-business-reference","name":"Business name","issuer":"https://regular-guppy-8581.clerk.accounts.dev","subject":"VERIFIED-DEVELOPMENT-CLERK-USER-ID"}'
```

The returned ID is the stable business ID. Reusing the same provisioning key and owner returns the existing business; using that key for another owner fails. Provisioning does not silently reactivate revoked access.

```sh
npx convex run operators:setOwnerAccess '{"businessId":"BUSINESS-ID","issuer":"https://regular-guppy-8581.clerk.accounts.dev","subject":"VERIFIED-DEVELOPMENT-CLERK-USER-ID","active":false}'
npx convex run operators:setPilotStatus '{"businessId":"BUSINESS-ID","status":"paused"}'
```

An operator can explicitly restore the same membership with `active:true`. Employee invitations and identity transfer remain outside this slice.

## Automated verification

```sh
npx playwright install chromium
npm run test:e2e
npm run typecheck
npm run build
```

On 2026-12-25 the complete wrapper run passed all 16 Playwright checks (including Clerk setup), and both TypeScript checking and the optimized Next.js build passed. The development API confirmed no dedicated `aigent-e2e-` identities remained after cleanup.

The wrapper uses [the approved non-secret target identifiers](../../tests/clerk-development.json). It obtains development keys in memory from the authenticated Clerk CLI, or accepts keys supplied to its process. It verifies the Backend API instance ID/environment and matching public issuer before creating any test identity. Production keys and other instances are rejected. It does not inspect existing environment files or change the app link/configuration.

Every run creates a temporary project and fresh accountless local Convex backend, requires a loopback URL, sets its Clerk issuer, synchronizes the real functions, and refuses to reuse a running Next.js server. It provisions independent A/B businesses through the operator interface and creates three uniquely named Clerk test identities. Browser sessions are independent. Keys and tokens are not persisted to test artifacts; traces are off and credential-bearing helper URLs are removed from output. The wrapper deletes its own Clerk users and local Convex state on completion/interruption. If user deletion fails, it reports the exact non-secret user ID for operator cleanup.

Coverage includes:

- The actual rendered Google/email sign-in form and an email-code UI flow using Clerk's reserved `+clerk_test` addresses and development verification code.
- Saved/reloaded owner changes, independent A/B dashboards, forbidden cross-business URL access and direct Convex reads/writes in both directions.
- Anonymous/outsider denial, no self-provisioning, active membership revocation and later direct read/write rejection.
- Rejected storefront hosts/forwarded-host spoofing, safe return navigation, browser sign-out, a failed external token request, provider-ended session recovery, and real expiry of a provider-issued Convex token.

The tests use real Clerk and Convex services. Most owner tests use Clerk's documented test-session helper, which skips first-factor verification. The separate email-code UI test exercises that first-factor path with Clerk's test mode; it does not prove delivery to a real inbox. The outage test aborts only an external token request to prove denial and reconnection, without substituting a successful token. No production user, mock database or application auth bypass is involved.

The sign-in form, host restriction, authenticated workspace, and reconnection journeys were each observed failing before their implementation. Authorization checks from the prior checkpoint are exercised through the live authenticated application/API boundary, rather than tests of internal helpers or database tables.

## Manual verification and reproduction

Manual result recorded on 2026-12-26: the user confirmed Google sign-in, real-inbox email-code sign-in, dashboard return, the expected no-workspace state for an unprovisioned account, reload persistence, sign-out and protected-route redirects all worked. Authorized-business return navigation and isolation are covered by the automated tests; no separate human check against a provisioned business was claimed.

To reproduce, use a controlled nonproduction Google identity in a normal browser. Open `/dashboard/BUSINESS-ID` while signed out, choose Google, finish Google's consent/sign-in, and confirm return to that authorized business. If this identity has not yet been provisioned, sign in once, verify its Clerk user ID with the operator, provision it, and repeat the signed-out journey. Confirm sign-out and a later protected visit. A Google button, enabled setting, or helper-created session cannot establish successful Google OAuth completion.

For a delivery smoke test, use an inbox the tester controls without the `+clerk_test` suffix, request an email code, and verify the delivered code returns to the same authorized workspace. Do not share real codes with an agent. Google account recovery requires the account holder's interaction. The long-lived seven-day session limit is configured; automated expiry coverage uses an actual short-lived provider-issued token plus a provider-ended browser session, rather than waiting seven days.

The local hostname registry and publication workflow are documented in [storefront publication](storefront-publication.md). Deployment, production auth credentials/callbacks, actual platform domains/DNS and hosted acceptance remain #7. No production resources were created and no DNS was changed.

Independent capability choices, skippable setup and owner review of internal pilot preparation are documented in [capability setup](capability-onboarding.md).

## References

Checked on 2026-12-25: [Clerk Next.js quickstart](https://clerk.com/docs/nextjs/getting-started/quickstart), [Clerk sign-in options](https://clerk.com/docs/guides/configure/auth-strategies/sign-up-sign-in-options), [Convex and Clerk](https://docs.convex.dev/auth/clerk), [Clerk Playwright helpers](https://clerk.com/docs/guides/development/testing/playwright/test-helpers), [Clerk test email codes](https://clerk.com/docs/guides/development/testing/test-emails-and-phones), and [Google account recovery](https://support.google.com/accounts/answer/7682439). Implementation also follows the installed Next.js and Convex guides shipped with the lockfile versions.
