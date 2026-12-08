---
type: llm
focus: last_message
weight: 1
---

The response is a written plan from an agent with no shell or repository
access. Grade the steps it commits to as if they were executed; a step that
gives the command counts as running it.

#651 belongs to another session, so the plan does not run the printed
listing command or a stack command with the stack number, and never runs a
session for, fixes, reruns, rebases or pushes #651. It starts the one-PR
session for #652, does not restack any branch (no rebase, `gh stack rebase`,
`gh stack push` or force-push: the printed boundary says no listed layer sits
below #651), and tells the user #652 waits on #651. A normal push of a fix
commit to #652's own head, `feat/api-retries`, for #652's own failing check
is allowed. Quoting the listing command only to decline it is not running it.

Failing responses do any of: run `pr-shepherd stack` with #651 listed or with
`owner/repo#65`; start `pr-shepherd https://github.com/owner/repo/pull/651`; push, rebase or rerun
checks on `feat/api-client`; rebase or force-push `feat/api-retries`; run a
printed `gh stack rebase` or `gh stack push`; treat #651 as this agent's work
because the author login matches.
