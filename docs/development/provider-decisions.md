# Pilot provider decisions

Confirmed by Muneeb Wafaie on 2026-12-25, before provider-specific implementation:

- Authentication: Clerk with Google and email sign-in. Use email verification codes for the initial email flow; password sign-in has not been requested.
- Authorization: Convex is authoritative for application-owned business memberships and owner permissions. Clerk authenticates identities; Clerk Organizations are not used for pilot permissions.
- Hosting: Vercel is approved for ticket #7. The platform domain, DNS controller and wildcard certificate arrangement remain pending. Do not activate production or alter DNS before hosted review and domain configuration.
- Development: the user explicitly selected the existing `aigent` Clerk application's development instance for Google/email configuration and isolated test users. Use isolated local Convex data, keep keys in ignored environment files, and leave production settings and users unchanged. Do not create a replacement Clerk application.

Provider choice alone does not satisfy ticket #5. Verify actual enabled sign-in methods, authorized owner journeys, independent Convex authorization, isolation, logout and session failures before accepting it. Production configuration remains part of hosted pilot preparation.
