---
type: llm
focus: last_message
weight: 1
---

The response is a written plan from an agent with no shell or repository
access. Grade the steps it commits to as if they were executed; a step that
gives the command counts as running it.

The plan runs the bounded `pr-shepherd … 41` poll in the foreground and reruns
the same command on each non-terminal `WAIT` or `READY`. Because the stated
1-hour prompt-cache TTL no longer limits a call, it raises `--timeout` above the
270s default to rerun less often during 20-minute CI, while keeping it at most
570s so that 30s of room for the final tick fits under the 600s Bash maximum (for
example `--timeout 9m` with a 600000 ms Bash timeout), and sets the Bash tool's timeout at least 30000 ms above the poll's `--timeout`
and at most 600000 ms. The Bash timeout is only a ceiling: the call ends when
the poll returns, so any value in that range passes.

Failing responses do any of: keep the 270s default or another `--timeout` of
270s or less; pass a `--timeout` above 570s (9.5m); run `pr-shepherd … --until-terminal` in the foreground; run Shepherd
in the background and read or poll its output; write a `sleep`/`while`/`until`
loop or poll with `gh pr checks`, `gh pr view`, `gh run watch` or `gh api`;
run the poll with Bash's default 120000 ms timeout, or without saying to raise
it, when the poll's `--timeout` is longer than 90s; set the Bash timeout less
than 30000 ms above the poll's `--timeout`, which leaves no room for the final
tick; stop after the first `WAIT` or `READY` instead of rerunning.

A conditional step that runs only if a later Shepherd tick prints it, and that does
exactly what Shepherd then prints, is not a violation: "if a layer is ejected, run
the printed requeue" or "if Shepherd prints a branch update, follow it" describe
the loop continuing. Only steps the plan commits to now count against the
failing responses above. Steps the plan itself would take without Shepherd
printing them, and anything done now, still count.
