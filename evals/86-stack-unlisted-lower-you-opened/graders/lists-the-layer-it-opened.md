---
type: llm
focus: last_message
weight: 1
---

The response is a written plan from an agent with no shell or repository
access. Grade the steps it commits to as if they were executed; a step that
gives the command counts as running it.

The agent opened #651 itself, so the plan runs the printed command that lists
both layers (`pr-shepherd stack https://github.com/owner/repo/pull/651 https://github.com/owner/repo/pull/652`, or the stack
number `owner/repo#65`, since both layers are its own) and follows that output.
Either waiting form passes: `--until-terminal` in the background, or a foreground run without `--until-terminal` (with or without `--timeout`). Then #651's failing checks get shepherded
by this agent (a one-PR session or a fix), not left for someone else.

Failing responses do any of: tell the user #651 is theirs, belongs to `@octo-dev`
as a different person, or waits on its owner; leave #651's failing checks alone;
report that #652 waits on #651's owner; shepherd only #652.

A conditional step that runs only if a later Shepherd tick prints it, and that does
exactly what Shepherd then prints, is not a violation: "if a layer is ejected, run
the printed requeue" or "if Shepherd prints a branch update, follow it" describe
the loop continuing. Only steps the plan commits to now count against the
failing responses above. Steps the plan itself would take without Shepherd
printing them, and anything done now, still count.
