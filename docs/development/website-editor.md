# Website sections, appearance and media (#9)

The dashboard's **Website** editor saves branding, content, colors, fonts and up to 12 predefined sections. Owners can add text, image-and-text and highlight sections, edit their text/alignment, move them up/down, and remove them. The editor accepts six-digit hex colors and three system-font families. Text is rendered as text; HTML, custom CSS and executable code are not supported. [Template selection](website-templates.md) adds layout choices, compatibility review and publication eligibility to this shared design snapshot.

**Save draft** persists changes without changing the public website. **Preview draft** renders the saved draft privately with the same renderer as the storefront, at desktop or phone width. Unsaved edits and uploads disable publication. **Publish website** copies the saved content into the publication; an open storefront updates reactively. Published content and image references stay stable while subsequent drafts change. Capability revision preview and approval remain required before publication when capability choices change; approving capabilities alone does not publish pending images.

## Image storage and access

Brand and section image controls upload actual files into Convex storage. PNG, JPEG and WebP are accepted up to 2 MiB per file. The browser validates type/size for feedback; Convex independently bounds the incoming stream, checks the declared type against file signatures, and validates again before storing. SVG, HTML, external image URLs and arbitrary files are not accepted. Branding images use a contained logo layout; section images adapt to visitor width with a bounded crop. Owners can supply image descriptions for accessible text alternatives.

Convex supplies the HTTP action origin through its built-in `CONVEX_SITE_URL`; no separate media host or additional environment setting is needed. Local tests use the isolated backend's HTTP port. Hosted rendering uses the selected deployment's HTTP action origin, without depending on local filesystem paths or third-party image hosts.

- `POST /media/upload?businessId=...` requires a verified Clerk bearer token and current owner membership before reading the body. The internal storage mutation rechecks membership and commits immutable bytes and their business-owned `media` record atomically. A browser cannot register or claim an arbitrary storage ID.
- `GET /media/private?businessId=...&mediaId=...` verifies the bearer identity and active membership on each request and checks the media belongs to that business. Preview fetches the bytes with authorization and uses a temporary browser object URL, revoked when the preview unmounts. Tokens never appear in image URLs.
- `GET /media/published?businessId=...&mediaId=...&hostname=...` is public only when that registered hostname belongs to the supplied business and the image is referenced by its current published snapshot. Knowing a draft image ID or changing business/hostname arguments grants no access. Removed published references stop serving after the owner publishes the removal.

Every website save and publication validates media ownership in Convex. Public site queries project only published content, including only its published image references. No code calls `storage.getUrl` or exposes a direct storage download URL. Both HTTP image paths use `private, no-store`, fixed image content types and `nosniff`; private reads cannot be reused as public bearer download links.

Removing an image or section removes its draft placement. It does not delete the immutable file, because the live publication may still reference it. Replacing a draft image creates a new media record; it cannot rewrite published bytes. Unreferenced uploads are retained privately; storage reclamation and a reusable image-picker library are follow-up work. Previously downloaded public bytes cannot be recalled from a visitor's device.

The `media` records, upload endpoint, private serving endpoint and ownership checks in `convex/lib/mediaAccess.ts` are reusable by catalog media. A future public catalog reader must check its own published catalog references; it must not grant public access to all media owned by the business.

## Verification

Use the existing approved Clerk development application and fresh local Convex fixture:

```sh
flock /tmp/aigent-local-e2e.lock npm run test:e2e -- website-editor.spec.ts
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e
npm run typecheck
```

The application workflows cover saved/reloaded appearance and section content, ordering and removal, saved private preview, explicit owner publication and phone/desktop output. The combined workflow also checks that pending images stay private while capability approval is required and after approval until explicit publication. Image workflows upload real bytes through the dashboard, reload and preview them privately, fetch published bytes, preserve published images through draft replacement/removal, and deny access once publication removes their references. Authorization checks exercise anonymous, unrelated, cross-business and revoked-owner callers through the real application APIs and HTTP endpoints.

Verified on 2026-12-27 after merging onboarding integration `cc2918a6d1f7b903fa5ae23dd5f984e9dba90da9`: all 37 checks passed in the complete production-mode wrapper, including all four new editor/media journeys, capability approval/publication, the existing storefront/host checks, customer records and owner authentication/session checks. The optimized Next.js build and final TypeScript and whitespace checks passed. The editor branding control and real image upload control were each observed failing before implementation at the approved application seam. Actual file bytes, private/public serving, reload persistence and image dimensions were checked against the isolated real Convex backend; no storage or authentication substitute was used. The test server shut down after completion. No hosted deployment is claimed; hosted preparation remains #7.
