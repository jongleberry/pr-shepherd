# PR #42 [TRIAGE]

**status** `READY` · **repo** `owner/repo`
**summary** 1 passing
Merge queue: No [Required]
Stack: 7 (layer 2/2, base main)
**merge queue** enabled `true` · inQueue `false`
**queue removal** reason `stack_out_of_order` · createdAtUnix `1715799000` · actor `@github-merge-queue`

## Instructions

1. GitHub removed PR #42 from the merge queue, and Shepherd has no failed queue-commit check to triage. The `**queue removal**` line above carries the raw reason and actor.
2. Decide from them. If the reason names a merge conflict, an invalid merge commit, or a stack that changed or is out of order, update the stack from the latest base (From a clean checkout of `owner/repo`, if `gh stack` does not track stack #7 locally, import it with `gh stack checkout 7`. Then check out the head branch of PR #42 and run `gh stack rebase`. Playbook: "Branch update".) and push it. If a person dequeued the PR (the actor is a user, not a bot or `github-actions`), make no change and report that. If the reason is missing or unclear, find out why before acting. Never enqueue the PR yourself. Playbook: "Merge queue ejection".
3. If the head is unchanged on the next poll, Shepherd escalates with `merge-queue-removed`; report what you found then.
4. Rerun Shepherd now.
