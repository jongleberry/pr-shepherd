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

### `reviewId=PRR_fenceprose` (@coderabbitai · Bot)

> Suggested rewrite of the retry loop:
>
> ```ts
> const step0 = await retry(() => run(0));
> const step1 = await retry(() => run(1));
> const step2 = await retry(() => run(2));
> const step3 = await retry(() => run(3));
> const step4 = await retry(() => run(4));
> const step5 = await retry(() => run(5));
> const step6 = await retry(() => run(6));
> const step7 = await retry(() => run(7));
> const step8 = await retry(() => run(8));
> const step9 = await retry(() => run(9));
> const step10 = await retry(() => run(10));
> const step11 = await retry(() => run(11));
> const step12 = await retry(() => run(12));
> const step13 = await retry(() => run(13));
> const step14 = await retry(() => run(14));
> const step15 = await retry(() => run(15));
> const step16 = await retry(() => run(16));
> const step17 = await retry(() => run(17));
> const step18 = await retry(() => run(18));
> const step19 = await retry(() => run(19));
> const step20 = await retry(() => run(20));
> const step21 = await retry(() => run(21));
> const step22 = await retry(() => run(22));
> const step23 = await retry(() => run(23));
> const step24 = await retry(() => run(24));
> const step25 = await retry(() => run(25));
> const step26 = await retry(() => run(26));
> const step27 = await retry(() => run(27));
> const step28 = await retry(() => run(28));
> const step29 = await retry(() => run(29));
> const step30 = await retry(() => run(30));
> const step31 = await retry(() => run(31));
> ```
>
> […5423 chars elided — reviewId=PRR_fenceprose is over the 2000-char cap; read the full review with: gh api graphql -f query='query { node(id: "PRR_fenceprose") { ... on PullRequestReview { body } } }' --jq .data.node.body]
>
> Conclusion 3: the loop must stop after five attempts and surface the last error.
> Conclusion 4: the loop must stop after five attempts and surface the last error.
> Conclusion 5: the loop must stop after five attempts and surface the last error.
> Conclusion 6: the loop must stop after five attempts and surface the last error.
> Conclusion 7: the loop must stop after five attempts and surface the last error.
> Conclusion 8: the loop must stop after five attempts and surface the last error.
> Conclusion 9: the loop must stop after five attempts and surface the last error.

## Instructions

1. Fix each warranted item.
2. Optional: If you reject a code review suggestion, journal why: `pr-shepherd apply journal https://github.com/owner/repo/pull/42 --transport rest '- <reason>'`.
3. Commit and push any changes to the PR head.
4. `$CHANGE_MESSAGE`: one sentence on what changed. Run even if no code changed to dismiss resolved reviews: `pr-shepherd apply review https://github.com/owner/repo/pull/42 --transport rest --dismiss-review-ids PRR_fenceprose --message "$CHANGE_MESSAGE" --require-sha HEAD`
5. Rerun Shepherd now.
