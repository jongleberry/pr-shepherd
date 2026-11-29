# PR #42 [TRIAGE]

**status** `FAILING` · **merge** `DIRTY`
**summary** 1 passing

## Instructions

1. Shepherd could not use the PR's base branch name from GitHub (empty, or characters outside `[A-Za-z0-9._/-]`), so it prints no command that names the base. Read it with `gh pr view https://github.com/owner/repo/pull/42 --json baseRefName` and quote it in any command you run.
2. The branch has merge conflicts (see `**branch**` above). Rebase the branch onto the base branch and resolve each conflict keeping both sides' changes unless they contradict. Never merge any other branch into the PR.
3. Commit any remaining conflict-resolution changes and push to the PR head branch with `--force-with-lease`.
4. Rerun Shepherd now.
