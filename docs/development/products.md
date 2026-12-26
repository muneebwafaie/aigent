# Products and variants (#11)

Owners prepare the online assortment at `/dashboard/<businessId>/products`, linked from merchandise capability setup. A product groups up to 12 uploaded photos, a description, shared INR price, and up to 100 size/color variants. Each variant can inherit the shared price or use its own override. These are input bounds rather than subscription allowances. Prices use integer paise at the Convex boundary; the UI accepts at most two decimals and positive prices up to ₹10,00,000. Currency remains INR.

The catalog's **Import spreadsheet** link opens mapped UTF-8 CSV upload and persisted row review. [Assortment import](assortment-import.md) documents stable keys, matching/conflicts, corrections, private draft changes and separately reviewed total-online allocations. It preserves this editor's product, variant and media identities.

Drafts may be incomplete. Publication requires a name, description, at least one photo, a positive shared price and at least one complete, unique size/color combination. Option pairs compare without case differences and with surrounding whitespace removed. The owner reviews a saved revision, then publishes that exact revision. Saving again invalidates the review. The backend rechecks completeness, ownership, product/variant relationships and photo ownership at the relevant boundaries. Disabled buttons are not the authorization mechanism.

Product preparation creates no stock quantity or movement. Online stock allocation and its history belong to #13; listing or uploading photos does not make merchandise available to buy. The mobile storefront lets anonymous visitors browse descriptions/photos, choose a size/color combination and see its resolved INR price. [Online allocation](online-stock.md) now supplies explicit reactive available quantity per published variant, initially zero; product publication still creates no stock. [Pickup requests](pickup-requests.md) add a mobile cart once the owner explicitly configures a WhatsApp destination and pickup instructions; cart/request creation reserves no stock.

Batch photo grouping, regrouping between saved drafts, checked shared-field edits and assortment review/publication are described in [assortment preparation](assortment-preparation.md). They preserve the same product/variant identities, publication snapshots and media boundaries.

## Identity, drafts and publication

Product and variant IDs are stable. An edit uses a revision to reject an older session's save instead of silently overwriting newer work. The editor keeps its loaded revision and unsaved input if another session writes. On a conflict, reload the page and reopen the listing before retrying. Variant records remain when removed from a draft so later transaction references can retain their identities. Draft membership comes from `products.draft.variantIds`; retained rows are not automatically active. Shopper options come from `products.published.variants`. Each supplied variant ID must belong to both the business and product being edited; owner authorization of the supplied business alone is insufficient.

Published products retain an explicit snapshot of the name, description, photos, shared price and variants with resolved prices. Later draft edits cannot alter that snapshot. Publication of product details is separate from website-content and capability approval; it does not approve or publish a website draft. Published listings are publicly visible only through the business's registered published website with its published merchandise capability enabled. Disabling the draft capability alone changes no live catalog. Publishing that disabled capability hides the catalog and its catalog-only images while retaining owner drafts and product snapshots.

Both owner and anonymous lists paginate. Public reads validate the business/hostname pair, query only published listings and return intended listing fields. They omit draft data, review/revision metadata, business internals, memberships and raw storage IDs. Every private catalog API independently requires active Convex owner membership. Supplied product, variant and media references are checked against their actual records.

## Shared media

Media uses #9's immutable business-owned media IDs, authenticated HTTP upload/private reads, and published-reference HTTP reads. Product photos reuse `ImageUpload`, `PrivateImage`, `ownedMedia` and the existing HTTP endpoints; no catalog upload service, public storage URL or URL-field substitute is introduced.

A bounded indexed `productPhotoReferences` lookup extends public image authorization alongside published website section/brand references. Publication replaces that product's photo references atomically. Removing or replacing a draft photo retains any still-published placement. After republishing removes the final public reference, the existing endpoint refuses anonymous access. Other published product or website references can keep the same immutable file public. Underlying uploads remain owner-private for reuse; removing a placement does not physically delete storage or a still-used image. The schema's validator helpers stay in `convex/lib`, preserving the isolated harness's existing library-copy bootstrap.

## Verification

The approved test seam is the owner dashboard and anonymous storefront, plus their public Convex/HTTP interfaces, against isolated real Convex data and the existing Clerk development instance. Use:

```sh
flock /tmp/aigent-local-e2e.lock npm run test:e2e -- products.spec.ts capabilities.spec.ts
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e
npm run typecheck
```

The product journeys cover saved/reloaded incomplete drafts, grouped real binary uploads, photos-only drafts without variants or availability, owner review, publication, mobile selection and inherited/overridden prices, draft/live photo retention and revocation, stale saves/reviews, incomplete/duplicate option and invalid-price rejection, exact public projections, capability publication gating, direct cross-business product/variant/media rejection, anonymous/unrelated/revoked-owner denial and independent owner sessions. Existing capability expectations now check actual catalog visibility instead of the retired merchandise placeholder. Appointment and inquiry capability behavior remains owned by its corresponding slices.

The missing product editor was observed failing before implementation; persisted draft and direct isolation checks subsequently passed. The catalog journey then failed at the absent merchandise workflow link before its implementation. The full production-mode suite subsequently passed all 52 checks in 9.8 minutes at `ed9c716`, including integration `4047a20` (templates, editor/media, customer imports and legacy-protection documentation). The optimized build and TypeScript checks passed. Cleanup confirmed that the recorded backend and Next process IDs and the temporary fixture were absent.

The owner return-path allowlist includes the product catalog as an explicit workspace destination. A focused check first demonstrated that an anonymous catalog visit lost its destination and returned to `/dashboard`; the allowlist now accepts only the exact catalog route and continues rejecting traversal, query strings, extra path segments and external URLs.


The later forms integration (`1c296be`) was merged with both schema additions, capability workflow links, public renderer slots and nested owner return paths retained. TypeScript passed after resolving the shared-file conflicts. A white-text Studio storefront then reproduced unreadable white catalog headings/variant controls on white product cards. The catalog card now sets its own text color, consistently with the existing inquiry cards; the same phone upload/publication/pricing journey covers this theme case. Post-merge focused verification exercises catalog, capability approval and inquiry workflows together.


Post-merge production verification passed all **15 focused checks** (`products.spec.ts`, `capabilities.spec.ts`, `forms.spec.ts`) in 4.1 minutes, including the previously failing white-text Studio catalog case, all six inquiry journeys and nested owner return navigation. The optimized build passed. The wrapper exited successfully; its recorded backend/Next process IDs and temporary fixture were absent afterward. No additional manual acceptance gate is required for #11. Stock allocation remains #13.

Before final handoff, merged preview preparation `7f13353` without deploying or changing any hosted resource. Explicit local `OWNER_ORIGIN` handling is unchanged by its assigned-preview fallback. The preview's existing guarded smoke cleanup now also refuses businesses containing product drafts, including drafts without media, so it cannot delete a business and orphan its catalog records. Final TypeScript and whitespace checks passed after this merge and guard extension; the preview-only operator cleanup was not invoked. Latest verified application evidence remains the 52-check full production run plus the 15-check production run after the forms merge and card-color fix.
