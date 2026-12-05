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

### `reviewId=PRR_fenced` (@coderabbitai · Bot)

> Apply this patch:
>
> ```diff
> +const value0 = compute(0);
> +const value1 = compute(1);
> +const value2 = compute(2);
> +const value3 = compute(3);
> +const value4 = compute(4);
> +const value5 = compute(5);
> +const value6 = compute(6);
> +const value7 = compute(7);
> +const value8 = compute(8);
> +const value9 = compute(9);
> +const value10 = compute(10);
> +const value11 = compute(11);
> +const value12 = compute(12);
> +const value13 = compute(13);
> +const value14 = compute(14);
> +const value15 = compute(15);
> +const value16 = compute(16);
> +const value17 = compute(17);
> +const value18 = compute(18);
> +const value19 = compute(19);
> +const value20 = compute(20);
> +const value21 = compute(21);
> +const value22 = compute(22);
> ```
>
> […5223 chars elided — reviewId=PRR_fenced is over the 1000-char cap; read the full review with: gh api graphql -f query='query { node(id: "PRR_fenced") { ... on PullRequestReview { body } } }' --jq .data.node.body]
>
> ```
> +const value191 = compute(191);
> +const value192 = compute(192);
> +const value193 = compute(193);
> +const value194 = compute(194);
> +const value195 = compute(195);
> +const value196 = compute(196);
> +const value197 = compute(197);
> +const value198 = compute(198);
> +const value199 = compute(199);
> ```

## Instructions

1. Fix each warranted item.
2. Optional: If you reject a code review suggestion, journal why: `pr-shepherd apply journal https://github.com/owner/repo/pull/42 --transport rest '- <reason>'`.
3. Commit and push any changes to the PR head.
4. `$CHANGE_MESSAGE`: one sentence on what changed. Run even if no code changed to dismiss resolved reviews: `pr-shepherd apply review https://github.com/owner/repo/pull/42 --transport rest --dismiss-review-ids PRR_fenced --message "$CHANGE_MESSAGE" --require-sha HEAD`
5. Rerun Shepherd now.
