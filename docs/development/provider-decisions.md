# Pilot provider decisions

Confirmed by Muneeb Wafaie on 2026-12-25, before provider-specific implementation:

- Authentication: Clerk with Google and email sign-in. Use email verification codes for the initial email flow; password sign-in has not been requested.
- Authorization: Convex is authoritative for application-owned business memberships and owner permissions. Clerk authenticates identities; Clerk Organizations are not used for pilot permissions.
- Hosting: Vercel is approved for ticket #7. The user has a domain but selected a Vercel-assigned domain for initial hosted testing. Prepare a preview using its actual assigned HTTPS URL and matching owner origin/auth configuration. Keep the owned domain and its DNS untouched. The final platform subdomain/DNS/certificate arrangement and production activation remain pending hosted review.
- Development: the user explicitly selected the existing `aigent` Clerk application's development instance for Google/email configuration and isolated test users. Use isolated local Convex data, keep keys in ignored environment files, and leave production settings and users unchanged. Do not create a replacement Clerk application.

Provider choice alone does not satisfy ticket #5. Verify actual enabled sign-in methods, authorized owner journeys, independent Convex authorization, isolation, logout and session failures before accepting it. Production configuration remains part of hosted pilot preparation.

Development configuration verified on 2026-12-25: application `app_3Ny3BHjub8KvDNsrp56sEJ1ifl5`, development instance `ins_3Ny3BKlM66vGGBbdL6xerEK1Fp7`, issuer `https://regular-guppy-8581.clerk.accounts.dev`. Google is enabled with shared development OAuth credentials; email sign-up/sign-in uses verification codes, and new sign-ups require verified email without a password. Clerk Organizations are disabled. The `convex` JWT template supplies audience `convex` with a 60-second lifetime. See [owner workspace setup and verification](owner-workspace.md) for the full settings record, isolated test procedure and remaining human Google OAuth/email-delivery smoke tests. No temporary app claim step is needed for this existing application.

Temporary hosting decision: a Vercel-assigned project/deployment URL can support hosted owner/login review. It does not automatically provide the platform-controlled per-business subdomains specified for the pilot. Preserve the hostname registry; document which hosted storefront/isolation checks remain pending rather than silently replacing the release URL model with path-based routing.
