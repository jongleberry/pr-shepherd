# PR #42 [ESCALATE]

**status** `READY` · **repo** `owner/repo`
**summary** 1 passing
Merge queue: No [Required]
Stack: 7 (layer 2/2, base main)
**merge queue** enabled `true` · inQueue `false`
**queue removal** reason `stack_out_of_order` · createdAtUnix `1715799000` · actor `@github-merge-queue`

⚠️ /pr-shepherd:pr-shepherd paused — manual intervention required

**Triggers:** `merge-queue-removed`

The PR left the merge queue without an actionable check failure, and the removal was unchanged after one investigation tick. GitHub reason: stack_out_of_order. Report what the investigation found. Confirm the removal was not intentional before adding it again.

## Merge queue removal

- reason: `stack_out_of_order`
- actor: `@github-merge-queue`
- createdAtUnix: `1715799000`

---

After completing manual fixes (and pushing if required), rerun `/pr-shepherd:pr-shepherd https://github.com/owner/repo/pull/42` to resume.

## Instructions

1. Stop — human direction is required before automated polling can resume. Report the evidence above and the decision the human must make; do not attempt a fix, rerun, requeue, branch update, or merge for this PR.
