# PR #42 [TRIAGE]

**status** `FAILING` · **repo** `owner/repo`
**summary** 1 inProgress
**transport** `rest`

## Unavailable transport fields

- `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
- `viewerAuthorization`: REST does not expose viewer capability fields
- `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
- `mergeQueue`: REST does not expose queue membership, entry or removal history
**activity** 0 commits · 0 review rounds · active: `CI / e2e`

## Failing checks

- external `https://app.codecov.io/gh/owner/repo/pull/42` — `codecov/project/rust` [conclusion: FAILURE]

## In-progress runs

- `900` — `CI` [status: IN_PROGRESS]
  concurrency: unreadable (no workflow file)

## Instructions

1. Remove the `gh event listen` hint from the PR description, because a merge can copy it into the commit message. Save the output of `gh api repos/owner/repo/pulls/42 --jq .body` to a file without its stderr, where `gh` prints this hint. Delete each `hint: if you need to wait for …` line outside a code fence with the indented `gh event listen` command and `- ` notes that `gh` printed directly under it, and change nothing else. Then run `gh api --method PATCH repos/owner/repo/pulls/42 -F body=@<file>` with that file.
2. Fix each warranted item.
3. Triage `## Failing checks`. Playbook: "CI failure triage".
4. Commit and push any changes to the PR head.
5. Rerun Shepherd now.
