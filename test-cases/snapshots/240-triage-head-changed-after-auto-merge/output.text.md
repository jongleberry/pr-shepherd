# PR #42 [TRIAGE]

**status** `READY`
**summary** 1 passing
**merge queue** enabled `false` · inQueue `false`
**auto-merge** method `SQUASH` · enabledAtUnix `1715790000` · by `@alice`
**head changed since merge request** requestedAtUnix `1715790000` · pushedAtUnix `1715792400` · headAtRequest `0ld456`

## Instructions

1. The head of PR #42 moved from `0ld456` to `abc123` after its merge was requested. GitHub merges the current head: `--match-head-commit` is checked only when the merge command runs. Check whether the current head has the review this repository needs.
2. If it does, or the push only updated the branch from its base and this repository keeps approvals across that, leave the request in place. Otherwise undo it: run `gh pr merge 42 --repo owner/repo --disable-auto`. Get the current head reviewed before requesting the merge again.
3. Rerun Shepherd now.
