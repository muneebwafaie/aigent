# Domain Docs

## Layout

This repo uses a single-context layout:

- `GLOSSARY.md`: domain vocabulary.
- `docs/adr/`: architectural and domain decisions.

## Before exploring

Read the root `GLOSSARY.md` and ADRs relevant to the work.

If a root `GLOSSARY-MAP.md` is introduced later, follow its links
to relevant context glossaries and also check context-scoped ADRs
under `src/<context>/docs/adr/`.

If these files are absent, proceed silently. Do not suggest creating
them upfront. The domain-modeling skill creates documentation as
terms and decisions are resolved.

## Use the glossary's vocabulary

Use defined domain terms in issue titles, proposals, hypotheses,
and tests. Avoid synonyms the glossary explicitly discourages.

If a needed concept is missing, reconsider invented terminology
or note the gap for domain-modeling.

## Flag ADR conflicts

Explicitly identify any proposal that contradicts an existing ADR,
including which decision it challenges and why it should be reopened.
