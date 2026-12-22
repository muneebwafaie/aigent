# Owner workspace foundation (#5)

This is a provider-neutral implementation checkpoint. **Issue #5 is not accepted:** social provider selection is pending, and sign-in deliberately shows configuration guidance instead of creating an identity service. The authenticated workspace component is ready to connect to the selected provider, but is not yet exposed by the dashboard route. No account, deployment, or production credential has been created.

## Run locally

Requires Node 20.9+ (the test wrapper uses `util.parseEnv`, available in Node 20.12+, and `import.meta.dirname`; use Node 22+ for development/tests).

1. `npm ci`
2. In one terminal, `npm run dev:backend`. With no linked account/configuration this creates a local Convex deployment and `.env.local`; it does not require a cloud account. Keep it running.
3. In another terminal, `npm run dev`. Open `http://localhost:3000`.

For the installed Convex 1.52 CLI, plain `convex dev` supports accountless local setup. `convex dev --local` is deprecated, and `convex deployment create local --select` rejects anonymous mode. Use the installed CLI help rather than copying older setup commands. The first run downloads the real Convex backend binary. Local state is in `.convex/`, which is ignored by Git.

## Identity and authorization

Business IDs are stable Convex business IDs, independent of social-provider subjects, users and hostnames. An identity uses the verified `(issuer, subject)` pair. Explicit per-business membership grants the `owner` role; the schema currently permits only this Basic role. Bookable staff are not dashboard members. No Clerk Organizations or second membership source has been introduced.

Convex owns membership authority. Private queries and mutations get a verified identity from Convex's auth context and check the current active membership for the supplied business ID. Changing a URL or supplying a business ID grants no permission. Unknown verified identities receive an empty business list, not a new workspace. The owner check is centralized in `convex/lib/access.ts`; every future private operation must use it and check referenced records belong to that business. No public read is introduced in this slice.

Owner access can be revoked independently of the identity-provider session. Reactive workspace reads depend on membership records, so revocation invalidates active subscriptions; every later mutation checks membership again. Pilot status is manually managed business metadata, independent of membership. A paused pilot does not currently delete the business or revoke access.

## Manual pilot provisioning

Only deployment operators with Convex CLI access can invoke internal functions. There is no browser-accessible provisioning endpoint. Confirm the selected deployment before each operator action; never run test setup against production.

After the provider is selected and configured, verify the owner's exact issuer and subject through its trusted administration tools. Do not bind an owner by a browser-supplied ID, email domain, or unverified email address. Use the exact issuer string used in verified tokens, including its trailing-slash convention.

```sh
npx convex run operators:provision '{"provisioningKey":"pilot-business-reference","name":"Business name","issuer":"https://VERIFIED-ISSUER","subject":"VERIFIED-SUBJECT"}'
```

Replace these placeholders with verified nonproduction identity values during development. The returned ID is the business ID. Reusing the same provisioning key and owner returns the existing business; using that key with another owner fails. This function does not silently re-enable revoked access.

```sh
npx convex run operators:setOwnerAccess '{"businessId":"BUSINESS-ID","issuer":"https://VERIFIED-ISSUER","subject":"VERIFIED-SUBJECT","active":false}'
npx convex run operators:setPilotStatus '{"businessId":"BUSINESS-ID","status":"paused"}'
```

The operator may explicitly restore the same membership with `active:true`. Employee invitations and identity transfer are outside this slice.

## Verification

```sh
npx playwright install chromium
npm run test:e2e
npm run typecheck
npm run build
```

The test wrapper creates a fresh temporary project and accountless local Convex backend for every run, checks that the backend URL is loopback, runs Playwright with that URL, and stops/removes its local state afterward. It refuses to reuse a running Next.js server. It neither shares the developer's `.convex` data nor replaces persistence with mocks. First-run backend/browser downloads need internet. Backend default ports must be available; stop your development backend before testing.

Current executable coverage: public landing/sign-in navigation; signed-out dashboard return navigation; real Convex rejection of anonymous private listing and public invocation of operator provisioning. The dashboard navigation test was observed failing before its redirect implementation. These tests do **not** prove social login, authenticated isolation, revocation, or private writes.

## Remaining acceptance work

- Record the chosen identity provider and enabled social connections before provider-specific implementation.
- Add its Next.js session integration and Convex token verification, with centralized owner-host restrictions, sign-out, safe return paths, session expiry/failure and the provider's account recovery path.
- Connect `components/workspace.tsx` to the authenticated dashboard routes. It already includes business selection, no-membership and denied-access states, saved business name editing, and retry/session guidance.
- Obtain an approved dedicated nonproduction identity application and controlled A/B/outsider identities. Configure matching local Convex auth settings. Do not create service accounts or use production users.
- Prove A/B dashboard access, denial of cross-business direct reads/writes, membership revocation, logout and session expiry in isolated black-box tests. A provider test-session helper does not prove Google OAuth; separately exercise actual selected social sign-in and its return navigation.
- Deployment, real platform domains/DNS, public hostname resolution and publication remain #6/#7. No hosting destination is selected here.

Official references checked on 2026-12-23: [Next.js installation](https://nextjs.org/docs/app/getting-started/installation), [Convex local development](https://docs.convex.dev/cli/local-deployments), and the installed Next.js/Convex documentation shipped with the pinned lockfile versions. Provider research lives in the parent investigation; no vendor is selected by this checkpoint.
