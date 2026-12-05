# PR #42 [TRIAGE]

**status** `UNRESOLVED_COMMENTS`
**summary** 1 passing
**transport** `rest`

## Unavailable transport fields

- `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
- `viewerAuthorization`: REST does not expose viewer capability fields
- `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
- `mergeQueue`: REST does not expose queue membership, entry or removal history

## Changes-requested reviews

### `reviewId=PRR_longbot` (@coderabbitai · Bot)

> Finding 0: `src/module0.ts` must validate its input before indexing.
> Finding 1: `src/module1.ts` must validate its input before indexing.
> Finding 2: `src/module2.ts` must validate its input before indexing.
> Finding 3: `src/module3.ts` must validate its input before indexing.
> Finding 4: `src/module4.ts` must validate its input before indexing.
> Finding 5: `src/module5.ts` must validate its input before indexing.
> Finding 6: `src/module6.ts` must validate its input before indexing.
> Finding 7: `src/module0.ts` must validate its input before indexing.
> Finding 8: `src/module1.ts` must validate its input before indexing.
> Finding 9: `src/module2.ts` must validate its input before indexing.
>
> […3221 chars elided — reviewId=PRR_longbot is over the 1000-char cap; read the full review with: gh api graphql -f query='query { node(id: "PRR_longbot") { ... on PullRequestReview { body } } }' --jq .data.node.body]
>
> Finding 56: `src/module0.ts` must validate its input before indexing.
> Finding 57: `src/module1.ts` must validate its input before indexing.
> Finding 58: `src/module2.ts` must validate its input before indexing.
> Finding 59: `src/module3.ts` must validate its input before indexing.

## Instructions

1. Fix each warranted item.
2. Optional: If you reject a code review suggestion, journal why: `pr-shepherd apply journal https://github.com/owner/repo/pull/42 --transport rest '- <reason>'`.
3. Commit and push any changes to the PR head.
4. `$CHANGE_MESSAGE`: one sentence on what changed. Run even if no code changed to dismiss resolved reviews: `pr-shepherd apply review https://github.com/owner/repo/pull/42 --transport rest --dismiss-review-ids PRR_longbot --message "$CHANGE_MESSAGE" --require-sha HEAD`
5. Rerun Shepherd now.
