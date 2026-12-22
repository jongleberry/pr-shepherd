# PR #42 [TRIAGE]

**status** `READY` · **repo** `owner/repo`
**summary** 1 passing
Merge queue: position 1 AWAITING_CHECKS [Required]
**merge queue** enabled `true` · inQueue `true` · state `AWAITING_CHECKS` · position `1` · enqueuedAtUnix `1715794000`
**head changed since merge request** requestedAtUnix `1715790000` · pushedAtUnix `1715792000`

## Instructions

1. The head of PR #42 moved to `abc123` after its merge was requested. GitHub merges the current head: `--match-head-commit` is checked only when the merge command runs. Check whether the current head has the review this repository needs.
2. If it does, or the push only updated the branch from its base and this repository keeps approvals across that, leave the request in place. Otherwise undo it: run `gh api graphql -f 'query=mutation DequeuePullRequest($id: ID!) { dequeuePullRequest(input: { id: $id }) { mergeQueueEntry { id } } }' -f id=PR_kwDOAAAAAAA`. Get the current head reviewed before requesting the merge again.
3. Rerun Shepherd now.
