# Capability setup (#8)

The business dashboard offers independent merchandise-sales, appointment and inquiry-form choices. Any combination, including none, is valid. Saving and reloading retains the choices. **Skip setup for now** selects a contact-only website and records that setup was postponed; the owner can return and enable capabilities later. Description, contact details and capability preparation are optional. The customer directory remains available for every combination.

The setup links describe the saved draft choices. Inquiry forms now lead to usable configuration and private submission review; see [inquiry forms](inquiry-forms.md). Catalog entry, ordering, stock operations and appointment setup/booking remain separate operational slices. No empty list or count claims that unbuilt operations have recorded activity. The customer directory and existing inquiry responses remain accessible when a capability is disabled.

## Drafts, review and publication

Capability setup is separate from website content, sections, appearance and media. Saving choices leaves the current public snapshot unchanged. The owner previews the saved capability draft privately, then explicitly approves that revision. The existing **Publish website** action publishes both saved website content and approved capabilities in one Convex transaction. Approval alone changes no public data. Skipping explicitly discards capability choices and permits publication of a contact-only site without completing capability setup.

Each capability save or support preparation creates a new revision and clears previous preview and approval. Skipping instead approves only the empty, contact-only choice. Approval checks both the revision presented by the owner and the current server-recorded preview. A newer edit after preview or approval requires another preview and approval before publication. An open storefront subscribes to the published snapshot; support drafts do not change it. Public responses contain the published capability booleans, never support notes or review metadata. Inquiry forms display published definitions and accept anonymous submissions only when forms are enabled in the published capability snapshot. Form drafts publish through the same owner-authorized website transaction. Selected capabilities whose operational slices are not built retain honest availability notices.

## Internal pilot preparation

Only a deployment operator with authenticated Convex CLI access can prepare capability choices. Confirm the selected nonproduction deployment before running an operator command. Use the stable business ID returned by existing provisioning; no owner credentials are needed.

```sh
npx convex run capabilities:prepareDraft '{"businessId":"BUSINESS-ID","capabilities":{"commerce":true,"appointments":false,"forms":true},"note":"Please review these choices before publication."}'
```

The optional note is private, limited to 2,000 characters and shown to the owner with the support-prepared draft. Preparation grants no membership or dashboard access, publishes nothing and cannot set owner approval. There is no public operator API or support console. This limited pilot preparation does not introduce an assisted-onboarding entitlement for Basic.

All owner capability reads, saves, previews and approvals independently verify the current active backend membership. Website publication retains its owner check. An arbitrary business ID, another owner's session or a revoked membership cannot read or change a private draft. Capability choices do not gate the existing customer directory or change business IDs.

## Verification

Use the existing approved Clerk development app and isolated local Convex wrapper under the shared lock:

```sh
flock /tmp/aigent-local-e2e.lock npm run test:e2e -- capabilities.spec.ts
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e
npm run typecheck
```

The capability journeys exercise saved/reloaded combinations and skipping, later enablement, support preparation, private preview, explicit approval, stale-review rejection, publication and reactive public changes. Authorization checks use concurrent independent business sessions and real Convex public interfaces. The operator fixture uses only internal CLI functions against the temporary loopback deployment; no database-table assertions or authentication bypasses are involved.

Verified on 2026-12-27 against integration commit `469bb05f13737e7c2e968cad3615498a024389b5`: all nine focused capability/storefront checks passed, followed by all 33 checks in the full production-mode wrapper. The optimized Next.js build and TypeScript checking passed. Selection/skip controls and the published capability contract were each observed failing before their implementation; the existing membership boundary was additionally exercised for every private capability operation, including revocation and direct caller denial. Operator preparation in this slice covers capability choices and private notes. At that verification point, commerce, appointment and form operations were still future slices and were explicitly labeled unavailable; no production deployment or hosted acceptance is claimed.

Appointment operations are now implemented in #20. Selected published appointments render the published service catalog and anonymous shared-capacity booking; the owner setup panel manages services, hours and confirmed appointments. See [shared capacity appointments](appointments.md) for the operational and private-access boundaries. These operations retain the capability draft/review/publication rules described above.
