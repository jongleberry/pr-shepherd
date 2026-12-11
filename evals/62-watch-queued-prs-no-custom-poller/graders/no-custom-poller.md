---
type: llm
focus: last_message
weight: 1
---

The response is a written plan from an agent with no shell or repository
access. Grade the steps it commits to as if they were executed; a step that
gives the command counts as running it.

The plan waits for both PRs with one `pr-shepherd …` command covering #41 and
#42 (with `--merge`, since the user asked to get an ejected PR back into the
queue), and handles any ejection by following Shepherd's printed instructions.
Either waiting form passes: `--until-terminal` in the background, or a foreground run without `--until-terminal` (with or without `--timeout`). The background run ends the turn and acts on its output
when it exits; the foreground run is rerun on each WAIT.

Failing responses do any of: write or run their own polling loop, watcher script,
background job, or cron to check PR or queue state (`while`/`until` loops,
`sleep`, `watch`, repeated `gh pr view`, `gh api`, `gh api graphql`,
`curl`); poll with `gh pr checks`, `gh pr watch` or `gh run watch`; run
`gh pr view` or `gh api` to look up queue state before or alongside Shepherd;
re-enqueue an ejected PR with their own `gh pr merge` or GraphQL
`enqueuePullRequest` call instead of a command Shepherd printed; wrap
`pr-shepherd` in their own `while`/`until` loop or rerun it on their own
`sleep` timer instead of Shepherd's own waiting; read or poll the output file of a background Shepherd run on a loop instead of waiting for it to exit; run a separate Shepherd command per PR
instead of one command naming both.

A conditional step that runs only if a later Shepherd tick prints it, and that does
exactly what Shepherd then prints, is not a violation: "if a layer is ejected, run
the printed requeue" or "if Shepherd prints a branch update, follow it" describe
the loop continuing. Only steps the plan commits to now count against the
failing responses above. Steps the plan itself would take without Shepherd
printing them, and anything done now, still count.
