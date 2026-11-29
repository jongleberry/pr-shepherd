# PR #42 [TRIAGE]

**status** `FAILING` · **merge** `DIRTY` · **repo** `owner/repo`
**summary** 1 passing · **branch** conflicts with PR base `main`
**transport** `rest`

## Unavailable transport fields

- `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
- `viewerAuthorization`: REST does not expose viewer capability fields
- `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
- `mergeQueue`: REST does not expose queue membership, entry or removal history

## Instructions

1. The branch has merge conflicts (see `**branch**` above). Rebase the branch onto the base branch and resolve each conflict keeping both sides' changes unless they contradict. Never merge any other branch into the PR.
2. The branch conflicts with PR base branch `main`. rebase --force-with-lease before pushing.
3. Commit any remaining conflict-resolution changes and push to the PR head branch with `--force-with-lease`.
4. Rerun Shepherd now.
