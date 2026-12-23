# PR #42 [TRIAGE]

**status** `READY`

## First-look items (1) — acknowledge status before acting

- `threadId=PRRT_resolved_reply` [↗](https://github.com/owner/repo/pull/42#discussion_r200) `src/thread-comments.ts:36` (@reviewer) [status: resolved, edited]
  - `commentId=PRRC_resolved_1` [↗](https://github.com/owner/repo/pull/42#discussion_r200) (@reviewer)
    > Original concern.
  - `commentId=PRRC_resolved_2` [↗](https://github.com/owner/repo/pull/42#discussion_r201) (@author)
    > Acknowledged, fixed in latest push.
  - `commentId=PRRC_resolved_3` [↗](https://github.com/owner/repo/pull/42#discussion_r202) (@reviewer)
    > Thanks. One follow-up: please add the missing test-case too.

## Instructions

1. If your tool display cut review text above, read what you missed before acting. The steps below do not name these items; pass only the IDs you did not see, fewer at a time if it is cut again: `pr-shepherd show https://github.com/owner/repo/pull/42 --ids PRRT_resolved_reply`.
2. Review every item under `## First-look items` before acting.
3. Read every item marked `[edited since first look]`, including edited summaries and edited first-look bullets, before deciding whether to resolve a matching thread.
4. Optional: If you reject a code review suggestion, journal why: `pr-shepherd apply journal https://github.com/owner/repo/pull/42 '- <reason>'`.
5. Rerun Shepherd now.
