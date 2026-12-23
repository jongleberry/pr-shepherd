# PR #42 [TRIAGE]

**status** `FAILING` · **merge** `DIRTY`
**branch** conflicts with PR base `main`
**transport** `rest`

## Unavailable transport fields

- `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
- `viewerAuthorization`: REST does not expose viewer capability fields
- `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
- `mergeQueue`: REST does not expose queue membership, entry or removal history

## Review summaries (edited since first look — already minimized; do not re-minimize)

### `reviewId=PRR_edit_conflict` (@reviewer)

> Re-reviewed after the rebase: the conflict resolution looks mostly right, one nit left.

## Instructions

1. If your tool display cut review text above, read what you missed before acting. The steps below do not name these items; pass only the IDs you did not see, fewer at a time if it is cut again: `pr-shepherd show https://github.com/owner/repo/pull/42 --ids PRR_edit_conflict --transport rest`.
2. The branch has merge conflicts (see `**branch**` above). Rebase the branch onto the base branch and resolve each conflict keeping both sides' changes unless they contradict. Never merge any other branch into the PR.
3. Read every item marked `[edited since first look]`, including edited summaries and edited first-look bullets, before deciding whether to resolve a matching thread.
4. Optional: If you reject a code review suggestion, journal why: `pr-shepherd apply journal https://github.com/owner/repo/pull/42 --transport rest '- <reason>'`.
5. Commit any remaining conflict-resolution changes and push to the PR head branch with `--force-with-lease`.
6. Rerun Shepherd now.
