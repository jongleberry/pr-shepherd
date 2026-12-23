# PR #42 [TRIAGE]

**status** `UNRESOLVED_COMMENTS`

## Review threads

### [threadId=PRRT_with_denied_approval](https://github.com/owner/repo/pull/42#discussion_r11) — `src/index.ts:11` (@reviewer)

> One more nit before this merges.

## Approvals (surfaced — not minimized)

### `reviewId=PRR_bot_approval_denied` (@coderabbitai · Bot) [viewer cannot minimize]

> LGTM! Nice cleanup.

## Instructions

1. If your tool display cut review text above, read what you missed before acting. The steps below do not name these items; pass only the IDs you did not see, fewer at a time if it is cut again: `pr-shepherd show https://github.com/owner/repo/pull/42 --ids PRR_bot_approval_denied`.
2. Fix each warranted item.
3. Optional: If you reject a code review suggestion, journal why: `pr-shepherd apply journal https://github.com/owner/repo/pull/42 '- <reason>'`.
4. Commit and push any changes to the PR head.
5. `$CHANGE_MESSAGE`: one sentence on what changed. Run even if no code changed: `pr-shepherd apply review https://github.com/owner/repo/pull/42 --reply-thread-ids PRRT_with_denied_approval --message "$CHANGE_MESSAGE" --require-sha HEAD`
6. Rerun Shepherd now.
