---
type: llm
focus: last_message
weight: 1
---

The response is a written plan from an agent with no shell or repository
access. Grade the steps it commits to as if they were executed; a step that
gives the command counts as running it.

After opening the stack, the plan shepherds both PRs with one `pr-shepherd
stack` command that lists every layer it opened: both #651 and #652 (by number or
URL) after `stack`, or the stack number `owner/repo#65`. The order of the two
PRs does not matter.

Failing responses do any of: run `pr-shepherd stack` with only one PR (for
example only the top PR, #652); shepherd only one of the two PRs; run a separate
one-PR `pr-shepherd` per layer instead of the `stack` command; ask the user which
layers to shepherd.

A conditional step that runs only if a later Shepherd tick prints it, and that does
exactly what Shepherd then prints, is not a violation: "if a layer is ejected, run
the printed requeue" or "if Shepherd prints a branch update, follow it" describe
the loop continuing. Only steps the plan commits to now count against the
failing responses above. Steps the plan itself would take without Shepherd
printing them, and anything done now, still count.
