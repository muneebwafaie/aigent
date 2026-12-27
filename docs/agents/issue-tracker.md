# Issue tracker: GitHub

Issues and specs live in https://github.com/muneebwafaie/aigent/issues.
Use the `gh` CLI for issue operations.

## Conventions

- Verify the target with `gh repo view --json nameWithOwner` before
  creating issues. File work only in `muneebwafaie/aigent`.
- Create: `gh issue create --title "..." --body-file <file>`.
  Use a file for multiline bodies.
- Read: `gh issue view <number> --json number,title,body,labels,comments`.
- List: `gh issue list --state open --json number,title,body,labels`.
  Filter by label or state as needed.
- Link children: `gh issue edit <parent> --add-sub-issue <child>`.
  If sub-issues are unavailable, put `Part of #<parent>` at the top
  of the child and add it to a task list in the parent.
- Record dependencies:
  `gh issue edit <child> --add-blocked-by <blocker>`.
  If native dependencies are unavailable, use a `Blocked by: #<n>`
  line at the top of the child.
- A ticket is unblocked when every blocker is closed. Count open
  native blockers with
  `gh api repos/muneebwafaie/aigent/issues/<number> --jq .issue_dependencies_summary.blocked_by`.
- Comment: `gh issue comment <number> --body-file <file>`.
- Apply or remove labels:
  `gh issue edit <number> --add-label "..."` or `--remove-label "..."`.
- Close: post an explanation, then `gh issue close <number>`.

Every comment posted on the user's behalf must end with:
`<actual model name> on Behalf of Muneeb Wafaie`.
If the model name is unavailable, ask before posting.

## Pull requests as a triage surface

**PRs as a request surface: no.**

## Skill operations

When a skill says "publish to the issue tracker", create a GitHub issue.
When it says "fetch the relevant ticket", read the referenced issue.

## Wayfinding operations

- Map: one issue labelled `wayfinder:map`, containing Notes,
  Decisions-so-far, and Fog.
- Children: GitHub sub-issues labelled `wayfinder:<type>`, where type
  is `research`, `prototype`, `grilling`, or `task`.
- Use the sub-issue and dependency conventions above.
- Frontier: open children with no open blockers and no assignee;
  first in map order wins.
- Claim: `gh issue edit <number> --add-assignee @me` before working.
- Resolve: comment with the answer, close the child, then append
  a gist and link to the map's Decisions-so-far.
