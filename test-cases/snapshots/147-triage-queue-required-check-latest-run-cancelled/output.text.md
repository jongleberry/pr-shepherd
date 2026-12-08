# PR #42 [TRIAGE]

**status** `FAILING` · **repo** `owner/repo`
**summary** 2 passing
Required status checks: web [Required]
Merge queue: No [Required]
**merge queue** enabled `false` · inQueue `false` · checkCommit `queue-commit-1`
**queue removal** reason `failed_checks` · createdAtUnix `1715799000` · actor `@github-actions` · commit `queue-commit-1` · parents `abc123`

## Failing checks

- `200` — `web › web` [conclusion: CANCELLED] [scope: merge_group, commit: queue-commit-1]
  Same workflow elsewhere — `web`, since 12:50Z: none found
    checked: `main` last 0 commits · merge queue newest 0 runs

## Instructions

1. Fix each warranted item.
2. Shepherd has no rerun to offer and no log excerpt to show for the checks under `## Failing checks`, so it cannot tell from GitHub's data why they failed or what would fix them. Find out before acting. Start with `gh run view 200 -R owner/repo`: it lists the run's jobs and annotations. Playbook: "Check follow-up".
3. If this PR's changes caused the failure, fix it and push. Otherwise make no change and keep what you found, even if a code change could work around the failure; do not rerun or retrigger these checks, including with an empty or no-op commit. If these checks are unchanged on the next poll, Shepherd escalates with `check-follow-up-unavailable`; report that diagnosis then.
4. Triage the merge-queue ejection before any requeue. Check `Same workflow elsewhere` under `## Failing checks` for recent runs of this workflow on the default branch and other merge-queue entries. If the `**queue removal**` reason shows GitHub removed the entry itself, rebase the PR head onto the latest base first. Never merge any other branch into the PR. The update gives the failure a fresh base to reproduce on; if the head already contains the base tip, it is satisfied, so do not retry it. If a person may have dequeued the PR, skip that update unless a conflict step above requires it. Shepherd printed no queue command for this session, so do not enqueue the PR. Playbook: "Merge queue ejection".
5. If the base update or a fix changed the head, commit any remaining changes and push to the PR head branch (`--force-with-lease` if you rebased it, a normal push if only a fix changed it). If neither did, do not push.
6. Rerun Shepherd now.
