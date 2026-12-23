# PR #42 [TRIAGE]

**status** `FAILING` · **merge** `DIRTY`
**branch** conflicts with PR base `main`
**transport** `rest`

## Unavailable transport fields

- `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
- `viewerAuthorization`: REST does not expose viewer capability fields
- `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
- `mergeQueue`: REST does not expose queue membership, entry or removal history

## Changes-requested reviews

### `reviewId=PRR_cr_conflict` (@reviewer)

> Please rebase and address the threading concerns raised in review.

## Instructions

1. If your tool display cut review text above, read what you missed before acting. The steps below do not name these items; pass only the IDs you did not see, fewer at a time if it is cut again: `pr-shepherd show https://github.com/owner/repo/pull/42 --ids PRR_cr_conflict --transport rest`.
2. Fix each warranted item.
3. The branch has merge conflicts (see `**branch**` above). Rebase the branch onto the base branch and resolve each conflict keeping both sides' changes unless they contradict. Never merge any other branch into the PR.
4. Optional: If you reject a code review suggestion, journal why: `pr-shepherd apply journal https://github.com/owner/repo/pull/42 --transport rest '- <reason>'`.
5. Commit any remaining conflict-resolution changes and push to the PR head branch with `--force-with-lease`.
6. Rerun Shepherd now.
