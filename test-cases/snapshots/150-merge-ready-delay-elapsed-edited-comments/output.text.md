# PR #42 [MERGE]

**status** `READY`
**summary** 1 passing

## Edited comments (2) — informational; edits do not block readiness

### [commentId=IC_bot_summary](https://github.com/owner/repo/pull/42#issuecomment-2) (@coderabbitai · Bot) [status: minimized, edited]

> Walkthrough updated after the latest PR description edit.

### [commentId=IC_human_edit](https://github.com/owner/repo/pull/42#issuecomment-3) (@reviewer) [edited since first look]

> Looks good overall. (edit: typo fixed)

## Instructions

1. If your tool display cut review text above, read what you missed before acting. The steps below do not name these items; pass only the IDs you did not see, fewer at a time if it is cut again: `pr-shepherd show https://github.com/owner/repo/pull/42 --ids IC_bot_summary,IC_human_edit`.
2. Run the auto-merge command exactly as printed: `gh pr merge 42 --repo owner/repo --match-head-commit abc123 --auto --merge`.
3. Only if GitHub reports that auto-merge is unavailable, run the plain merge fallback: `gh pr merge 42 --repo owner/repo --match-head-commit abc123 --merge`.
4. If `gh` reports a GraphQL rate limit, run: `gh api -X PUT repos/owner/repo/pulls/42/merge -f sha=abc123 -f merge_method=merge`.
5. Rerun with the same options until it merges or needs work. If your other run has these flags, add this PR there.
