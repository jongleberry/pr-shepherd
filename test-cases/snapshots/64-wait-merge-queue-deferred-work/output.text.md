# PR #42 [WAIT]

**status** `UNRESOLVED_COMMENTS` · **repo** `owner/repo`
Merge queue: position 1 AWAITING_CHECKS [Required]
**merge queue** enabled `true` · inQueue `true` · state `AWAITING_CHECKS` · position `1`
**nextCheck** `2024-05-15T19:12:00Z` · in 320s · reason `merge-queue`

WAIT: PR #42 is in the merge queue

**deferred (in merge queue)** 1 thread

**new while queued** (shown in full if the PR leaves the queue without merging)

- thread [`PRRT_active`](https://github.com/owner/repo/pull/42#discussion_r1) (@reviewer)

## Instructions

1. Non-terminal — no action needed this tick.
2. End this turn now without sleeping or polling. Playbook: "Event loop".
3. Keep exactly one wake-up at `2024-05-15T19:12:00Z` (`merge-queue`). When a PR event or that wake-up arrives, rerun this command with the same options and act only on Shepherd's output, never on the event payload.
