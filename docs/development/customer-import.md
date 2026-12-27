# Reviewed customer import (#28)

In **Customers → Import customers**, upload a UTF-8 comma-separated CSV exported from a spreadsheet. The fixed column mapping is `external_id,name,phone,email,notes,customer_id`; columns can be reordered, and optional columns can be omitted. `external_id` and `name` are required. Unknown/duplicate headers and malformed quoting reject the file. Quoted commas, double quotes, newlines, CRLF and a UTF-8 BOM are supported. Keep phone numbers and identifiers as spreadsheet text to preserve leading zeroes and `+`.

`external_id` is a case-sensitive, stable reference chosen by the owner, unique across this business's imports (for example `old-register:001`). Reuse it for the same person in every later file; never recycle it for somebody else. Separate source lists should use distinct prefixes. This reference binds to the accepted customer ID only when applied. Filename, row order and contact fields are not identity keys. A supplied `customer_id` explicitly identifies an existing directory record and is independently checked for business ownership. An existing reference cannot be reassigned to another customer.

Every preview is persisted and has its own URL. Preview creates no customers. Each row starts at **Skip**. The owner sees incoming values alongside current candidate details and chooses an addition or a specific update before **Apply reviewed changes**. Blank optional cells preserve existing values on update; supplied nonblank cells replace them, including notes. Use the ordinary customer editor to clear a field. Invalid rows stay skipped; fix the source file and preview again. Duplicate references within a file are invalid, including the first occurrence.

An accepted reference or explicit customer ID proposes its fixed customer. Otherwise an exact normalized name plus email proposes a match only when unique. Name, email and digit-normalized phone similarities offer ambiguous candidates for explicit selection or an explicit separate-person addition. Phone alone never selects or updates a customer. Multiple candidate matches remain ambiguous. Normalization trims, collapses name whitespace and ignores name/email case; it does not infer country codes, fuzzy spellings or email aliases. The owner must review every proposed update, including a repeat import.

Apply is one atomic Convex mutation. It rejects duplicate row decisions, illegal choices, foreign customer references and two accepted rows targeting the same customer. A business-wide customer revision invalidates outstanding previews after any customer addition/edit or accepted import. The UI disables stale apply and offers **Refresh preview**, which recomputes matches and resets decisions. The mutation checks the same revision independently, so concurrent imports/edits cannot silently overwrite newer details. Applying an already applied preview returns its original result without replaying writes. A separate reimport resolves accepted references to the same customer and still requires review. The owner must ensure an old source file contains the intended current details before approving its updates.

Pilot bounds are 100 data rows and 128 KiB UTF-8 per file, and 2,000 existing customers per business for similarity matching. Split larger files. Businesses beyond the matching bound receive an explicit error; nothing is partially imported. More than five similarity candidates makes a row invalid until an explicit customer ID is supplied. These limits bound transactional reads and persisted preview size; this slice does not provide XLSX parsing, arbitrary column mapping, bulk clearing, record deletion, transaction history or visitor accounts.

Every preview/read/apply requires current owner membership through Convex. A preview ID does not grant access. Cross-business references fail or remain invalid without exposing the referenced person's details. Public storefront queries do not expose imports or customer contact data.

Customer create, edit and import mutations increment `businesses.customerRevision` in the same transaction as their writes; an absent revision on existing businesses means zero. Future customer-writing workflows must maintain this revision too. Website content and business-name edits do not invalidate customer previews.

Verification uses the existing isolated Clerk development / real local Convex wrapper:

```sh
flock /tmp/aigent-local-e2e.lock npm run test:e2e
npm run typecheck
npm run build
```

Verified on 2026-12-27: the full optimized local wrapper atop integration `cc2918a` completed with 40 passing checks and one timing failure in the new concurrency test. That test read the previous list URL immediately after clicking a customer link; it now explicitly waits for the customer URL. Its corrected focused run atop editor/media integration `4a24ed0` passed both the journey and Clerk setup (2/2). All eight import journeys have therefore passed across these runs; this is not a claim of a second completely green full-suite run. The focused run used the merged website schema/media/bootstrap context and exited successfully after deleting its own test identities and fixture. TypeScript and optimized Next.js builds passed.

The import journeys cover persisted review/additions, updates and reimport identity, shared phones and ambiguous/invalid rows, concurrent owner edits and refresh, independent A/B owners and forged references, anonymous/outsider denial, membership revocation, concurrent apply/retries and conflicting row decisions, and CSV quoting/header/size/row validation with searchable persisted results. The first addition, proposed-match, duplicate-reference, stale-preview and forbidden-upload-page behaviors were observed failing before their respective implementations at the approved real owner/Convex seam.

The shared wrapper also bounds subprocess shutdown: it checks both exit and signal status, subscribes before signaling, escalates after five seconds and continues identity/fixture cleanup after a six-second deadline. The corrected focused run exercised successful shutdown with this helper. No production configuration, persistence substitute or visitor account is involved.
