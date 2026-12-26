# Online stock allocation (#13)

Basic tracks only units explicitly set aside for website sales (ADR 0002). Shop stock and unrecorded in-store sales are outside this balance. Catalog creation, saving, review and publication do not allocate stock.

## Balance and movement boundary

Each stable business/product/variant has one ONLINE balance. `allocatedQuantity` is the total allocation including units already committed to accepted orders; `committedQuantity` protects those units. Available quantity is allocation minus commitments. Both quantities are nonnegative safe integers, and allocation cannot fall below commitments. Owner adjustments never write committed quantity. Before an opening allocation, the public available quantity is explicitly zero.

Opening is a one-time **set** of allocation, including zero. Restock **adds** a positive count. Damage **subtracts** a positive count. Correction **sets** allocation to a nonnegative count, including zero; it is never an additive restock. The UI explains the resulting availability before submission. Corrections require a note; notes and movements are owner-private.

`convex/lib/onlineStock.ts` owns this boundary; `stock.adjust` is its owner-facing API and future import mutations call `adjustOnlineAllocation` in their transaction. No caller-supplied commitment field is accepted.

One Convex mutation must validate the references and current version, write the balance and append its immutable movement together. Movements record a monotonic per-variant revision, timestamp, actor, reason, input, before/after allocation and commitment values, and resulting availability. Newest-first cursor pagination keeps history useful without an unbounded ledger read.

Every adjustment carries the owner's observed balance revision and an operation ID. A competing accepted adjustment invalidates that revision; the owner must review current stock before applying a new operation. Operation IDs are unique within a business, and their stored product/variant and normalized command must match. An exact retry of a successful operation returns its original result and appends nothing. Reusing its ID with different input is rejected. Authentication and actual record ownership are checked even for retries. Failed operations change neither balance nor history.

## Extension contract

Future reviewed import allocations must call the same set-allocation boundary, carrying the revision captured by import review and a stable per-row operation ID. Reimporting a quantity means setting a reviewed allocation, never automatically adding it. A changed balance invalidates the preview and needs review again. General draft saves remain independent of stock.

Future #16 order acceptance must extend this boundary in the same mutation as the order transition, check available quantities for every line, increase committed quantity and append accepted-sale movements atomically. Pending requests and WhatsApp navigation create no commitment. Accepted quantity remains protected through fulfillment; a later explicit order transition may consume allocation and commitment together. Do not clear commitments just because an import, draft edit, correction, payment update or notification occurs. Cancellation and explicit sellable-return restocking will need their own idempotent transitions and movement reasons; a refund alone never restocks. These transaction workflows are not implemented by #13, and no synthetic orders exist solely to exercise a future API.

## Publication and access

Only variants in the current published product snapshot expose `availableQuantity`, through the existing published business/hostname/commerce gate. Draft-only or removed-from-publication variants have no public quantity endpoint. Draft removal alone preserves a still-published variant until republishing. Public projections contain no balance internals, operation IDs, notes, actors or movement history. Availability updates reactively without republishing product or website content.

Every private operation independently requires active owner membership and validates the actual product's business and variant's business/product relationship. Retained removed variant identities keep their private history; an adjustment must refer to an active draft or still-published variant. Owners can allocate before publication without leaking draft variants to shoppers.

## Verification

The approved seam is the owner dashboard and anonymous storefront plus their direct public Convex interfaces, using isolated real Convex and the approved Clerk development instance. Run focused tests through `flock /tmp/aigent-local-e2e.lock npm run test:e2e -- stock.spec.ts`, then the final integrated suite with `E2E_PRODUCTION=1`. Record final observed evidence here after verification.

The focused test first failed at missing explicit public availability, then passed after persisted opening allocations and owner history were added. Extending the same journey next failed at the missing adjustment-reason control; opening, restock, damage and set-correction then passed on phone/desktop with reactive anonymous quantities. The expanded focused run passed **4 checks** (including setup) in **1.2 minutes**. It additionally covers A/B/outsider/anonymous/revoked-owner access, actual foreign product/variant references (including another product in the same business), unpublished allocations, removed variants and retained private history, hostname/capability gates, safe-integer limits and invalid/no-op cases, atomic rejected changes, concurrent same-key retries, competing decrements, stale owner forms with explicit current-stock review, and 23 chronological ledger entries across pages. No synthetic orders or raw database assertions are used.

Before final handoff, merged the latest `integration/basic-tier-pilot` (`7d8a229`) at `1cab517`, preserving appointment schema, clock fixtures, private links, public renderer and styles. The only conflict was additive CSS; both stock and appointment rules remain. **All 67 production-mode E2E checks passed in 15.3 minutes** using `E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e`, including the optimized Next build, products/media/publication, appointments, inquiries, customers and access/session regressions. `npm run typecheck` and `git diff --check` passed afterward. The wrapper exited successfully after dedicated Clerk identity cleanup. Its recorded fixture `/tmp/aigent-e2e-SZ5NPe` and wrapper/backend/Next PIDs (715942, 716021, 716403) were all absent afterward.

For #14, use opening for an uninitialized balance and correction for an existing balance, with the stock revision captured at preview; stock changes invalidate that preview. Preserve the matched stable variant ID. For #16, extend the movement-reason validator only with implemented order transitions, keep all line commitments and the order state in one transaction, and preserve each balance's revision/idempotency discipline. Acceptance increases commitments while leaving allocation unchanged, so availability falls; explicit later consumption may reduce allocation and commitments together. Owner/import operations can never clear commitments. The commitment floor is implemented now; end-to-end accepted-order and return preservation will be exercised with those actual workflows rather than invented order fixtures.
