# Website template selection (#10)

## Design and compatibility rules

The pilot proves a small library of predefined responsive layouts. These choices are implementation examples, not an agreed template allowance for Basic. The eventual library direction remains roughly eight to ten designs; higher-tier products and upgrade checkout are outside this slice.

| Template | Publication | Layout and styling |
| --- | --- | --- |
| Classic | Basic | One continuous column, generous spacing, rounded images and outlined highlights. Existing websites without a template identifier use this layout. |
| Studio | Basic | Introduction beside a separate content column on desktop, stacked on phones; ruled sections, wide images with square corners and solid accent-edge highlights. Section text uses left alignment. |
| Editorial | Private premium preview | Centered masthead and introduction above a two-column section grid on desktop, stacked on phones; numbered section cards and strong accent rules. |

Template selection is part of the website design snapshot. Switching changes only its template identifier. Title, description, contact, brand name, font, colors, logo, section identifiers/order/kinds/content, image references and text alternatives remain intact. Capability choices and review revisions are separate and are not rewritten by template selection. Templates share the existing content renderer, editor, immutable business-owned media and publication boundary. Capability content continues through the renderer's children slot, so catalog, appointments and forms can integrate without implementing separate template-specific business workflows.

Studio intentionally displays all section text left aligned. **Template adjustments** identifies each affected centered section by heading (or position), explains that the saved alignment is retained, and suggests editing it or choosing another layout. Image sections use a wider crop in Studio; the same review asks the owner to check the crop in phone and desktop preview and replace the draft image if needed. Original bytes and references stay intact. Switching back to Classic restores the saved alignment and crop. No content is silently deleted or converted. Editorial preserves section alignment and uses the Classic image ratio within its narrower cards; owners should review wrapping in both preview widths.

Appearance controls continue to apply in every template. Template styling controls structure, spacing, borders, image crop and heading treatment. There is no HTML, CSS or custom-code field. The owner sees the selected layout description and eligibility before saving, compatibility adjustments in the editor, and the saved layout and adjustments alongside private preview. A necessary visual adjustment is review guidance, not another capability-approval revision or an invented manual approval gate.

Saving a template or its customization changes only the private draft. The public website and public image authorization continue to use the last publication until the owner explicitly publishes. Premium designs can be saved, customized and previewed privately. Convex independently checks the persisted template against the business's actual tier before publication; caller-supplied eligibility or tier cannot authorize it. Basic-only publication does not provision a higher tier or offer checkout.

## Verification

The confirmed seam is black-box owner dashboard, private draft preview, anonymous storefront and direct public application APIs against the isolated real Convex/approved Clerk development fixture. Tests cover retained content, styling and immutable media; visible compatibility adjustments; different desktop/phone layouts; publication updates without navigation; and premium publication denial independently of the UI. Existing media, capabilities and membership tests continue to cover their respective boundaries.

Run focused development checks and the final complete production-mode check under the shared lock:

```sh
flock /tmp/aigent-local-e2e.lock npm run test:e2e -- templates.spec.ts
E2E_PRODUCTION=1 flock /tmp/aigent-local-e2e.lock npm run test:e2e
npm run typecheck
```

Verified on 2026-12-27 after integrating `397fbcf4f4d03381314c40e6b420b904a97dbaa1` (including customer imports and the bounded test cleanup helper). The Basic selection control was observed failing before implementation; its complete retained-content/media and layout journey then passed. The premium choice was separately observed missing before implementation; its customization, private preview, authoritative publication rejection and A/B isolation journey then passed.

The final complete production-mode wrapper passed all **47 checks** against isolated real Convex and the approved Clerk development instance, including both template journeys, stale capability-approval rejection, unknown-template and forged-eligibility denial, cross-business image rejection, all customer-import checks and the existing editor/media workflows. The optimized Next.js build, TypeScript and whitespace checks passed. The wrapper exited successfully after cleaning up its temporary users, backend and fixture. No deployment or additional manual acceptance gate is required for this local slice. Growing the design library and hosted pilot preparation remain follow-up scope.

Before committing, merged the latest integration tip `90929efb3b6d7740ffac92ddeec715209e8fc82d`; its changes since the tested base were confined to provider-decision documentation. The final TypeScript and whitespace checks passed after that merge. No hosting, legacy-site configuration or DNS was changed.
