# Aigent

A Basic-tier pilot for independent retailers and service businesses in India, built with Next.js and a shared Convex backend.

Start with [local owner workspace setup](docs/development/owner-workspace.md). Owners sign in with Clerk Google/email, while Convex owns business memberships and authorization. Automated tests use the approved Clerk development instance and a fresh isolated local Convex backend. The user confirmed Google and real-inbox email sign-in smoke checks on 2026-12-26, completing #5.

Owners can prepare, privately preview and publish a minimal website on a registered platform subdomain. See [storefront publication and local hostname configuration](docs/development/storefront-publication.md). The isolated [hosted owner review and deployment runbook](docs/development/hosted-preview.md) covers the initial Vercel-assigned preview; release tenant domains/DNS and production activation remain #7.

The approved product scope and testing decisions are in [the pilot specification](docs/specs/basic-tier-pilot.md). Work is tracked in [GitHub Issues](https://github.com/muneebwafaie/aigent/issues).
