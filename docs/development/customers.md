# Customer records (#27)

From a provisioned business dashboard, choose **Customers** to list records, find a person, add an existing relationship, or open and edit their contact details and notes. Only the customer's name is required. Phone, email and notes are optional. Saving a record creates no visitor account and requires no action from that person.

Each manual addition creates its own stable customer ID, even when names or phone numbers match. Editing one record does not change another person sharing its phone. Customer records belong to a business, rather than to a Clerk user. The existing independent Convex identity and active owner membership authorize every customer query and mutation. Selecting a business ID does not grant permission; reading or editing a customer additionally checks its business. No customer function exposes records to anonymous visitors. Revoking owner membership removes open customer views and denies subsequent operations.

Lists load in pages of 20, newest additions first. Find searches names, phone numbers and emails through a business-filtered Convex text index. The last search word supports prefix matching; search is case-insensitive. Full phone searches ignore spaces, parentheses and punctuation. Search results use relevance order. Notes are private detail text and are not searched. Convex text search limits apply: no fuzzy matching, at most 16 terms per query, and terms longer than 32 characters are not indexed. This is not arbitrary substring matching.

The backend trims fields, requires a name of 1–120 characters, bounds phone numbers to 40 characters and emails to 254, validates supplied phone/email formats, and limits notes to 2,000 characters. Optional fields can be cleared through edit. A failed save leaves the form available for correction.

Use the existing isolated real-Clerk/real-Convex wrapper; do not select a shared or production backend:

```sh
flock /tmp/aigent-local-e2e.lock npm run test:e2e -- customers.spec.ts
npm run typecheck
npm run build
```

The customer journeys cover persisted create/reload/detail navigation, edits and name/phone/email search, pagination and finding older records, invalid edits preserving saved details, distinct people sharing a phone, independent concurrent A/B owners, mismatched business/customer references through URLs and direct Convex requests, anonymous/outsider denial, immediate membership revocation, and safe customer destinations across sign-in. They use the already approved development application and delete their dedicated identities and isolated local Convex data through the shared wrapper.

Verified on 2026-12-27: the serialized full wrapper passed all 25 checks, including nine customer journeys and the 16 existing authentication/workspace checks. TypeScript checking and the optimized Next.js build passed. The create, edit/find and customer-return journeys were each observed failing before implementation at the approved owner-app/real-Convex seam. The sign-out/sign-in journey allows 60 seconds for its multiple real provider interactions; it does not retry or bypass failed assertions.

Spreadsheet import (#28) is available through **Customers → Import customers**. See [reviewed customer imports](customer-import.md) for the CSV format, stable references, matching, explicit decisions and conflict handling. Use the customer detail page for [deliberately associated orders, appointments, inquiries and recorded spending](customer-history.md). Customer entry creates none of those models and does not require customer registration.
