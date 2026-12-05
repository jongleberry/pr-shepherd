# PR #42 [TRIAGE]

**status** `PENDING` · **merge** `BLOCKED` · **reviewDecision** `CHANGES_REQUESTED`

## Review threads

### [threadId=PRRT_open0](https://github.com/owner/repo/pull/42#discussion_r900) — `src/module0.ts:10` (@coderabbitai · Bot) [reviewId=PRR_stale1]

> Thread 0: guard the empty input before indexing.

### [threadId=PRRT_open1](https://github.com/owner/repo/pull/42#discussion_r901) — `src/module1.ts:11` (@coderabbitai · Bot) [reviewId=PRR_stale2]

> Thread 1: guard the empty input before indexing.

### [threadId=PRRT_open2](https://github.com/owner/repo/pull/42#discussion_r902) — `src/module2.ts:12` (@coderabbitai · Bot) [reviewId=PRR_stale1]

> Thread 2: guard the empty input before indexing.

## Changes-requested reviews

- `reviewId=PRR_stale1` (@coderabbitai · Bot) [pending inline threads — already surfaced; dismiss once all inline threads are resolved]

- `reviewId=PRR_stale2` (@coderabbitai · Bot) [pending inline threads — already surfaced; dismiss once all inline threads are resolved]

## Instructions

1. Fix each warranted item.
2. Optional: If you reject a code review suggestion, journal why: `pr-shepherd apply journal https://github.com/owner/repo/pull/42 '- <reason>'`.
3. Commit and push any changes to the PR head.
4. `$CHANGE_MESSAGE`: one sentence on what changed. Run even if no code changed: `pr-shepherd apply review https://github.com/owner/repo/pull/42 --reply-thread-ids PRRT_open0,PRRT_open1,PRRT_open2 --message "$CHANGE_MESSAGE" --resolve-thread-ids PRRT_open0,PRRT_open1,PRRT_open2 --require-sha HEAD`
5. Rerun Shepherd now.
