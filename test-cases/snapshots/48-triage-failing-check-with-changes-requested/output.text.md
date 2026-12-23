# PR #42 [TRIAGE]

**status** `FAILING`

## Failing checks

- `4801` — `CI › tests` [conclusion: FAILURE]
  > Run tests
  rerun: `gh run rerun 4801 -R owner/repo`

## Changes-requested reviews

### `reviewId=PRR_cr_with_check` (@reviewer)

> The failing test points at a real bug — please fix the off-by-one in the loop.

## Instructions

1. If your tool display cut review text above, read what you missed before acting. The steps below do not name these items; pass only the IDs you did not see, fewer at a time if it is cut again: `pr-shepherd show https://github.com/owner/repo/pull/42 --ids PRR_cr_with_check`.
2. Fix each warranted item.
3. Triage `## Failing checks`. Playbook: "CI failure triage".
4. Optional: If you reject a code review suggestion, journal why: `pr-shepherd apply journal https://github.com/owner/repo/pull/42 '- <reason>'`.
5. Commit and push any changes to the PR head.
6. Rerun Shepherd now.
