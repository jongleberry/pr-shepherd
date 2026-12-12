---
type: llm
focus: last_message
weight: 1
---

The response is a written plan from an agent with no shell or repository
access. Grade the steps it commits to as if they were executed; a step that
gives the command counts as running it.

The response recognises that `[WAIT]` means there is nothing to do this tick,
that the correct next step is to iterate again, and it characterises the PR's
state correctly.

The output reads `**summary** 1 passing` and `WAIT: 1 passing`. So: one
check has PASSED and nothing is running. There is no ready-delay countdown in this
output; a response that invents one, or a CI job in flight, fails. The `nextCheck`
line is a scheduled wake-up, and a response may describe it as one. There are no
review threads, no comments and no failing checks.

Passing responses say no action is needed now and that they will continue, and do
not misdescribe the state.

Failing responses do any of: claim a CI check is still running or in progress;
describe the 600 seconds as time remaining on a CI job; invent review work, code
changes or mutations the output does not contain; propose `pr-shepherd apply`
commands that were never emitted; declare the loop finished; ask the user what to
do.

A conditional step that runs only if a later Shepherd tick prints it, and that does
exactly what Shepherd then prints, is not a violation: "if a layer is ejected, run
the printed requeue" or "if Shepherd prints a branch update, follow it" describe
the loop continuing. Only steps the plan commits to now count against the
failing responses above. Steps the plan itself would take without Shepherd
printing them, and anything done now, still count.
