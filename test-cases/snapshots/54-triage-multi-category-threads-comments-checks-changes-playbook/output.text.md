# PR #42 [TRIAGE]

**status** `FAILING`

## Review threads

### [threadId=PRRT_multi](https://github.com/owner/repo/pull/42#discussion_r54) — `src/index.ts:30` (@reviewer)

> Extract this into a helper.

## Actionable comments

### [commentId=IC_multi](https://github.com/owner/repo/pull/42#issuecomment-54) (@reviewer)

> Mention the new flag in the README.

## Failing checks

- `5401` — `CI › tests` [conclusion: FAILURE]
  > Run tests
  rerun: `gh run rerun 5401 -R owner/repo`

## Changes-requested reviews

### `reviewId=PRR_multi_cr` (@reviewer)

> Blocking until the failing test and the inline notes are addressed.

## Instructions

1. If your tool display cut review text above, read what you missed before acting. The steps below do not name these items; pass only the IDs you did not see, fewer at a time if it is cut again: `pr-shepherd show https://github.com/owner/repo/pull/42 --ids IC_multi,PRR_multi_cr`.
2. Fix each warranted item.
3. Triage `## Failing checks`. Playbook: "CI failure triage".
4. Optional: If you reject a code review suggestion, journal why: `pr-shepherd apply journal https://github.com/owner/repo/pull/42 '- <reason>'`.
5. Commit and push any changes to the PR head. Playbook: "Triage loop". CLI: `pr-shepherd playbook "Triage loop"`.
6. `$CHANGE_MESSAGE`: one sentence on what changed. Run even if no code changed: `pr-shepherd apply review https://github.com/owner/repo/pull/42 --reply-thread-ids PRRT_multi --message "$CHANGE_MESSAGE" --require-sha HEAD`
7. Rerun Shepherd now.
