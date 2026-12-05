# PR #42 [TRIAGE]

**status** `PENDING` · **merge** `BLOCKED`
**transport** `rest`

## Unavailable transport fields

- `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
- `viewerAuthorization`: REST does not expose viewer capability fields
- `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
- `mergeQueue`: REST does not expose queue membership, entry or removal history

## Review threads

### [threadId=rest-thread-900](https://github.com/owner/repo/pull/42#discussion_r900) — `src/module0.ts:10` (@coderabbitai · Bot) [reviewId=PRR_stale1]

#### [commentId=PRRC_900](https://github.com/owner/repo/pull/42#discussion_r900) (@coderabbitai · Bot)

> Thread 0: guard the empty input before indexing.

### [threadId=rest-thread-901](https://github.com/owner/repo/pull/42#discussion_r901) — `src/module1.ts:11` (@coderabbitai · Bot) [reviewId=PRR_stale2]

#### [commentId=PRRC_901](https://github.com/owner/repo/pull/42#discussion_r901) (@coderabbitai · Bot)

> Thread 1: guard the empty input before indexing.

### [threadId=rest-thread-902](https://github.com/owner/repo/pull/42#discussion_r902) — `src/module2.ts:12` (@coderabbitai · Bot) [reviewId=PRR_stale1]

#### [commentId=PRRC_902](https://github.com/owner/repo/pull/42#discussion_r902) (@coderabbitai · Bot)

> Thread 2: guard the empty input before indexing.

## Changes-requested reviews

- `reviewId=PRR_stale1` (@coderabbitai · Bot) [pending inline threads — already surfaced; dismiss once all inline threads are resolved]

- `reviewId=PRR_stale2` (@coderabbitai · Bot) [pending inline threads — already surfaced; dismiss once all inline threads are resolved]

## Instructions

1. Fix each warranted item.
2. Optional: If you reject a code review suggestion, journal why: `pr-shepherd apply journal https://github.com/owner/repo/pull/42 --transport rest '- <reason>'`.
3. Commit and push any changes to the PR head.
4. `$CHANGE_MESSAGE`: one sentence on what changed. Run even if no code changed: `pr-shepherd apply review https://github.com/owner/repo/pull/42 --transport rest --reply-thread-ids rest-thread-900,rest-thread-901,rest-thread-902 --message "$CHANGE_MESSAGE" --adopt-existing-replies --resolve-thread-ids rest-thread-900,rest-thread-901,rest-thread-902 --require-sha HEAD`
5. Rerun Shepherd now.
