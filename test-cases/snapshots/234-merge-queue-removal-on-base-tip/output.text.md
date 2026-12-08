# PR #42 [MERGE]

**status** `READY`
Merge queue: No [Required]
**merge queue** enabled `true` · inQueue `false` · checkCommit `queue-commit-1` · queue commit on current base tip
**queue removal** reason `failed_checks` · createdAtUnix `1715799000` · actor `@github-actions` · commit `queue-commit-1` · parents `613cd20e,abc123`

## Failed queue checks

- `37106358227` — `CI › tests` [conclusion: FAILURE] [scope: merge_group, commit: queue-commit-1]
  > OpenRouter HTTP 529: provider temporarily unavailable

## Instructions

1. GitHub removed this PR from the merge queue because the checks under `## Failed queue checks` failed on its queue commit. That commit was built on the current base tip, so no branch update is needed or possible: the command below rebuilds the same queue commit. Report the failed job (name, run, and the cause shown) to the user when you requeue.
2. Run the merge queue command exactly as printed: `gh pr merge 42 --repo owner/repo --match-head-commit abc123`.
3. If gh says auto-merge is disabled instead of adding the PR to the queue, run the queue API fallback: `gh api graphql -f 'query=mutation EnqueuePullRequest($pullRequestId: ID!, $expectedHeadOid: GitObjectID!) { enqueuePullRequest(input: { pullRequestId: $pullRequestId, expectedHeadOid: $expectedHeadOid }) { mergeQueueEntry { id } } }' -f pullRequestId=PR_kwDOAAAAAAA -f expectedHeadOid=abc123`.
4. Rerun with the same options until it merges or needs work. If your other run has these flags, add this PR there.
