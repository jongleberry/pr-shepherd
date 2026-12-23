# PR #42 [TRIAGE]

**status** `FAILING`

## Actionable comments

### [commentId=IC_with_check](https://github.com/owner/repo/pull/42#issuecomment-47) (@reviewer)

> Please also update the changelog for this change.

## Failing checks

- `4701` — `CI › lint` [conclusion: FAILURE]
  > Run oxlint
  rerun: `gh run rerun 4701 -R owner/repo`

## Instructions

1. If your tool display cut review text above, read what you missed before acting. The steps below do not name these items; pass only the IDs you did not see, fewer at a time if it is cut again: `pr-shepherd show https://github.com/owner/repo/pull/42 --ids IC_with_check`.
2. Fix each warranted item.
3. Triage `## Failing checks`. Playbook: "CI failure triage".
4. Optional: If you reject a code review suggestion, journal why: `pr-shepherd apply journal https://github.com/owner/repo/pull/42 '- <reason>'`.
5. Commit and push any changes to the PR head.
6. Rerun Shepherd now.
