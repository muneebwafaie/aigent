# Assortment preparation (#12)

This slice prepares the online assortment from a phone album and informal notes. It uses the existing product draft, immutable business-owned media and authenticated upload/private image endpoints. It does not allocate stock, import a spreadsheet, approve capabilities or publish website content.

## Owner workflow

The product page offers **Assortment photos**, a multiple-file input using the same authenticated HTTP endpoint and binary checks as individual product/website images. Assign a product group name to each uploaded photo; matching names form one draft when **Save grouped photo drafts** is used. Successful uploads remain available in the current page if another file fails. Save groups before leaving: unplaced uploads remain private, but this slice does not add a persistent media-library picker or restore unsaved placements. Group saving creates no variants or quantities.

**Regroup saved photos** moves selected photos from one saved product into another or splits them into a new draft. Both product revisions are checked, both reviews are invalidated and both placements change atomically. Product IDs, variants, prices and other details stay with their existing products. An emptied draft remains available for correction. Published placements and image access remain unchanged until a completed draft is reviewed and published; an incomplete new group stays private. No immutable media file is rewritten or deleted.

Select saved drafts under **Shared details and assortment review**. Check description and/or shared INR price before applying. Unchecked fields are absent from the mutation, not replaced by form defaults. A checked empty field explicitly clears it. Names, photos, stable variant IDs, options, variant price overrides and any published snapshot remain unchanged. Edit individual exceptions using the existing product editor. Applying shared fields uses the revisions captured on selection and rejects the whole operation if any selected draft has changed; clear/reselect before retrying. Review explicitly loads the current saved revisions so it includes saved individual exceptions.

**Review selected drafts** shows each saved description, photos, price, variants and completeness problems. **Publish completed drafts** publishes only complete reviewed revisions. Incomplete drafts remain private, and a prior published snapshot stays live if its replacement is incomplete. Any intervening save/regroup invalidates review; stale batch publication rejects atomically, including otherwise-ready members of that batch. Product publication never approves capabilities or publishes website/template changes.

Input bounds are 60 photos and 20 new groups per upload batch, 12 distinct photos per product and 20 selected drafts per bulk operation. They bound request size and work, not subscription allowances. Each new private Convex mutation verifies active owner membership, checks every referenced product against the business, and revalidates stored variant/product/business and media/business relationships. Regrouping additionally requires every selected photo to belong to the current source draft. Public reads and published-reference image authorization retain #11's boundaries. No stock balance, stock movement or allocation is created or reset.

## Exercise fixture and evidence boundaries

`tests/fixtures/informal-assortment.json` describes a synthetic four-product Pune clothing assortment: a linen shirt with an exceptional L price, an indigo kurta, an ochre cotton stole with its own care description/price, and an unidentified sample whose options remain unknown. Eight named photo files span these groups. The browser exercise deliberately puts a kurta back photo into the shirt group before correcting it. The fixture uses small PNG test bytes rather than photographs supplied by a real retailer.

The approved seam is the actual owner dashboard and anonymous storefront backed by isolated real Convex and the approved Clerk development instance. Effort evidence from this fixture is a **scripted application exercise**, never a human owner or field pilot study. Recorded interactions and elapsed script time can identify repeated steps and exercise corrections; they cannot establish owner time, usability, assistance needed, assortment readiness in the field, repeat use, transactions or subscription willingness. No one-product or ten-minute onboarding goal is assumed.

Real pilot observation remains a separate activity: record the retailer's intended assortment and informal source records, start/end/pauses, grouped and corrected photos, shared edits and per-product exceptions, missing details, assistance and owner publication decisions. Keep incomplete items private and report what was actually observed without fabricating a success threshold. This is evidence collection, not a new manual release gate for behavior covered by the approved automated seam.

## Verification

```sh
flock /tmp/aigent-local-e2e.lock npm run test:e2e -- assortment.spec.ts products.spec.ts
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e
npm run typecheck
```

The assortment journey was observed failing at the absent **Assortment photos** input before implementation. An earlier setup attempt failed before reaching that seam because the test requested a Clerk token immediately after navigation; waiting for the existing authenticated catalog made the setup deterministic. Neither that setup failure nor static checking is claimed as behavioral verification.

The focused journeys exercise persisted grouping and correction, shared fields and individual exceptions, incomplete-versus-complete batch publication, phone storefront images/prices, independent owner denial and actual cross-business reference checks. Separate concurrent owner sessions exercise stale batch edits/publication and atomic rejection. Published media moves through two products and into a private incomplete split to verify snapshot retention, shared references and final anonymous revocation while the owner retains access. Explicit price clearing preserves neighboring fields and the previous published listing.

The wrapper prints only its nonsecret fixture path and backend/runner PIDs for cleanup verification. It retains the existing isolated local backend and approved Clerk development user lifecycle; no new credentials, auth application, provider, deployment or hosted resource is used.

On 2026-12-27 the focused wrapper passed **all 9 checks** (three new assortment journeys, the existing five product journeys and Clerk setup) in 2.3 minutes. The synthetic assortment journey logged **56 instrumented owner-control operations** and a **10,111 ms scripted window**, with four products, eight named binary uploads, five variants, three published products and one incomplete private draft. This window includes network/assertion waits and anonymous phone storefront verification, and excludes sign-in and website/capability fixture setup. It is not owner active time, a usability result or an onboarding target. Two correction outcomes were exercised: moving the deliberately misfiled kurta photo and correcting common care wording. Three individual exceptions were retained: L-shirt price, stole description and stole price. The nonsecret observed record is [stored separately](evidence/assortment-scripted-exercise.json); the test emits a fresh record on subsequent runs.

The focused wrapper completed normally, including its development-user deletions. Its recorded fixture directory and backend/Next/browser process IDs were absent afterward. TypeScript and whitespace checks passed. Production-mode integrated verification is recorded below after merging the latest integration branch.
