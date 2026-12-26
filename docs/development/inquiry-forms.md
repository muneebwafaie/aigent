# Inquiry forms (#26)

The approved verification seam is the real owner application and anonymous published storefront, backed by isolated local Convex data. Direct calls to those public Convex operations additionally exercise hostile inputs and authorization independently of page protection. The existing Clerk development instance and shared `flock /tmp/aigent-local-e2e.lock` test wrapper remain the only test target.

## Publication and response meaning

Forms belong to a stable business ID. Owners prepare separate saved drafts of form titles, descriptions, and text, single-choice or date fields. Every field has a stable ID and an independent required flag. Saving a draft does not change the live website. The existing website publication action copies saved form definitions into their live versions in the same transaction as the owner-approved capability choices and website content. Only published sites with the published forms capability enabled expose forms or accept inquiries; choosing a capability in a draft does not enable visitor actions.

Each inquiry stores the form definition and answers used when it was submitted. Changing labels, choices, required flags, removing fields or changing the form title later cannot reinterpret previous responses. Submissions from a replaced live revision are rejected with instructions to use the updated form, rather than silently validating against a different definition.

Dates collect information only. Submitting a date neither books an appointment nor creates an order or stock/capacity commitment. The visitor sees this distinction beside the form and in its on-screen confirmation. Visitors need no account, email or phone unless the owner adds a suitable text field. There is no public submission lookup or private management link for inquiries; response review is exclusively for the owning business.

## Boundaries

Every private list, definition read/save and response list/detail operation independently checks current active owner membership in Convex. Referenced forms and responses must belong to that authorized business, and a response detail must belong to the referenced form. Public calls carry both the storefront's registered hostname and business ID. A mismatched hostname, business, form or live revision cannot redirect a submission into another context. Public projections contain only published definitions, never drafts, private responses or membership metadata.

The backend validates definitions and visitor answers, including required whitespace-only text, lengths, exact choice membership, real calendar dates, duplicate answer IDs and unknown fields. Limits keep definition reads bounded: up to 20 forms per business, 20 fields per form and 20 choices per choice field; titles and labels up to 120 characters, descriptions and text answers up to 2,000, and choice labels up to 120. These are technical bounds of the current implementation, not approved Basic subscription allowances or commercial entitlements. Owner response lists paginate newest first.

Conditional logic, calculations, files, visitor registration, delivery integrations and automatic customer identity matching are outside this slice. Appointment/commerce behavior is exercised only where those workflows actually exist; no invented appointment table or placeholder operation is evidence of booking isolation.

## Verification

Run focused workflows or the production-mode integrated wrapper with:

```sh
flock /tmp/aigent-local-e2e.lock npm run test:e2e -- forms.spec.ts
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e
npm run typecheck
```

The six form journeys cover real owner configuration and edits, anonymous phone submission and confirmation, required-field focus and errors, authoritative hostile-input validation, draft/live isolation and stale revisions, preserved original questions/choices/dates, repeated and past informational dates, capability preview/approval/publication, concurrent A/B isolation, foreign form/response references, anonymous/unrelated/revoked owner denial, safe sign-in return and review of responses older than the first page. The phone journey also publishes a white-text website theme and verifies that form labels and confirmation remain legible on their cards. Each test uses its own business fixtures and revokes its temporary fixture memberships afterward; the shared wrapper removes all dedicated identities and the local backend.

The missing owner form-creation action was observed failing before implementation. The initial create/publish/submit/reopen journey and the subsequent draft/edit/history journey passed independently. Hostile-input and concurrent-owner checks passed at the real public Convex interface. After merging website appearance/media and customer imports, the phone check exposed white form labels on a white card; a scoped form/confirmation text color fixed that observed failure. Sign-in return checks await completed navigation and provider sign-out before capturing or reusing their private destination. Focused checks then passed, including older-response pagination.

Verified on 2026-12-27 at runtime/test commit `f3469fe`, including integration tip `4047a206784e2912acbbd3baa1a33bbb2a3e81e5`: all 53 production-mode end-to-end checks passed in 10.8 minutes, including all six inquiry journeys and the existing capability, customer/import, template, media, storefront and authentication workflows. The optimized Next.js build and TypeScript checking passed. The phone journey used Studio; the draft/history journey also verified that rejected premium-template publication cannot publish a form draft. Production mode changes only the Next.js build/start mode; all backend data and Clerk identities remain isolated development resources. After the completed run, all recorded own process IDs and its temporary Convex fixture were absent.

An earlier run was interrupted while integrating newer templates. SIGTERM cleanup left Playwright's separate Next process group alive after the wrapper exited; that owned group was removed and its absence and port release verified. Allow a progressing suite to finish, then merge and run checks justified by the actual changes. Any unavoidable interruption must include verification of that run's own web-server group; the current shared wrapper's immediate-child cleanup alone did not cover this observed cancellation case.

No appointment workflow exists on this integrated tip. Repeated and past form dates, the informational confirmation, historical response meaning and isolated persistence are verified. The cross-workflow appointment-availability regression remains for the scheduling integration.

The scheduling integration in #20 now supplies the missing cross-workflow regression through actual owner/public workflows. It configures an inquiry date alongside a published bookable service, records available starts, submits and reopens the persisted inquiry, verifies no appointment and unchanged real availability, then successfully books that same start and observes the owner appointment and protected capacity. The check passed focused and production-mode verification with isolated real Convex data on a white-text Studio phone storefront. See [appointment verification evidence](appointments.md#verification-evidence) for the combined-run results and the separately rechecked authentication timing failure.
