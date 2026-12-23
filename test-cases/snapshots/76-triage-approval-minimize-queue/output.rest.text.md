# PR #42 [TRIAGE]

**status** `READY`
**transport** `rest`

## Unavailable transport fields

- `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
- `viewerAuthorization`: REST does not expose viewer capability fields
- `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
- `mergeQueue`: REST does not expose queue membership, entry or removal history

## Approvals (surfaced — not minimized)

### `reviewId=PRR_bot_approval_minimize` (@coderabbitai · Bot)

> LGTM! Nice cleanup.

## Instructions

1. If your tool display cut review text above, read what you missed before acting. The steps below do not name these items; pass only the IDs you did not see, fewer at a time if it is cut again: `pr-shepherd show https://github.com/owner/repo/pull/42 --ids PRR_bot_approval_minimize --transport rest`.
2. Rerun Shepherd now.
