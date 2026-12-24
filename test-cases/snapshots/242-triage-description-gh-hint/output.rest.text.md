# PR #42 [TRIAGE]

**status** `READY` · **repo** `owner/repo`
**summary** 1 passing
**transport** `rest`

## Unavailable transport fields

- `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
- `viewerAuthorization`: REST does not expose viewer capability fields
- `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
- `mergeQueue`: REST does not expose queue membership, entry or removal history

## Instructions

1. Remove the `gh event listen` hint from the PR description, because a merge can copy it into the commit message. Save the output of `gh api repos/owner/repo/pulls/42 --jq .body` to a file without its stderr, where `gh` prints this hint. Delete each `hint: if you need to wait for …` line outside a code fence with the indented `gh event listen` command and `- ` notes that `gh` printed directly under it, and change nothing else. Then run `gh api --method PATCH repos/owner/repo/pulls/42 -F body=@<file>` with that file.
2. Rerun Shepherd now.
