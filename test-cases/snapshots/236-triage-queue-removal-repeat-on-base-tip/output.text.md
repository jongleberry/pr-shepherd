# PR #42 [TRIAGE]

**status** `FAILING` · **repo** `owner/repo`
Merge queue: No [Required]
**merge queue** enabled `true` · inQueue `false` · checkCommit `queue-commit-1` · removals on this head `2` · queue commit on current base tip
**queue removal** reason `failed_checks` · createdAtUnix `1715799000` · actor `@github-actions` · commit `queue-commit-1` · parents `613cd20e,abc123`

## Failing checks

- `37106358227` — `CI › tests` [conclusion: FAILURE] [scope: merge_group, commit: queue-commit-1]
  > OpenRouter HTTP 529: provider temporarily unavailable
  Same workflow elsewhere — `CI`, since 12:50Z: none found
    checked: `main` last 0 commits · merge queue newest 0 runs

## Instructions

1. Fix each warranted item.
2. Triage `## Failing checks`. Playbook: "CI failure triage".
3. Some checks under `## Failing checks` have no rerun Shepherd can offer. Playbook: "Check follow-up".
4. Triage the merge-queue ejection before any requeue. Check `Same workflow elsewhere` under `## Failing checks` for recent runs of this workflow on the default branch and other merge-queue entries. The removed queue commit was built on the current base tip, so no branch update is needed: requeueing this head rebuilds the same queue commit on the same base. Shepherd printed no queue command for this session, so do not enqueue the PR. Playbook: "Merge queue ejection".
5. If the base update or a fix changed the head, commit any remaining changes and push to the PR head branch (`--force-with-lease` if you rebased it, a normal push if only a fix changed it). If neither did, do not push.
6. Rerun Shepherd now.
