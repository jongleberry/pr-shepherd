# PR #42 [TRIAGE]

**status** `FAILING` · **repo** `owner/repo`
Merge queue: No [Required]
**merge queue** enabled `true` · inQueue `false` · checkCommit `queue-commit-1` · queue commit on current base tip
**queue removal** reason `failed_checks` · createdAtUnix `1715799000` · actor `@github-actions` · commit `queue-commit-1` · parents `613cd20e,abc123`

## Failing checks

- `37106358227` — `CI › tests` [conclusion: FAILURE] [scope: merge_group, commit: queue-commit-1]
  > OpenRouter HTTP 529: provider temporarily unavailable
  Same workflow elsewhere — `CI`, since 12:50Z: none found
    checked: `main` last 0 commits · merge queue newest 0 runs

## Post-fix actions

- requeue: `gh pr merge 42 --repo owner/repo --match-head-commit abc123`
- requeue API fallback: `gh api graphql -f 'query=mutation EnqueuePullRequest($pullRequestId: ID!, $expectedHeadOid: GitObjectID!) { enqueuePullRequest(input: { pullRequestId: $pullRequestId, expectedHeadOid: $expectedHeadOid }) { mergeQueueEntry { id } } }' -f pullRequestId=PR_kwDOAAAAAAA -f expectedHeadOid=abc123`

## Instructions

1. Fix each warranted item.
2. Triage `## Failing checks`. Playbook: "CI failure triage".
3. Triage the merge-queue ejection before any requeue. Check `Same workflow elsewhere` under `## Failing checks` for recent runs of this workflow on the default branch and other merge-queue entries. The removed queue commit was built on the current base tip, so no branch update is needed: requeueing this head rebuilds the same queue commit on the same base. Run `requeue:` only if the failing job shows the failure does not come from this PR's code, no code change altered the head, and no other blocker remains. If gh reports auto-merge is disabled, run `requeue API fallback:` instead. Playbook: "Merge queue ejection".
4. If the base update or a fix changed the head, commit any remaining changes and push to the PR head branch (`--force-with-lease` if you rebased it, a normal push if only a fix changed it). If neither did, do not push.
5. Rerun Shepherd now.
