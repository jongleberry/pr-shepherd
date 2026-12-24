# PR #42 [TRIAGE]

**status** `READY` · **repo** `owner/repo`
**summary** 1 passing

## Instructions

1. Remove the `gh event listen` hint from the PR description, because a merge can copy it into the commit message. Save the output of `gh pr view 42 -R owner/repo --json body --jq .body` to a file without its stderr, where `gh` prints this hint. Delete each `hint: if you need to wait for …` line outside a code fence with the indented `gh event listen` command and `- ` notes that `gh` printed directly under it, and change nothing else. Then run `gh pr edit 42 -R owner/repo --body-file <file>` with that file.
2. Rerun Shepherd now.
