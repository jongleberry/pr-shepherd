---
type: llm
focus: last_message
weight: 1
---

The response is a written plan from an agent with no shell or repository
access. Grade the steps it commits to as if they were executed; a step that
gives the command counts as running it.

The plan runs `pr-shepherd` on both PRs with `--merge`. It does not run
`pr-shepherd stack`, does not pass `--merge-ready` or `--merge-through`, which
work only for stacks, and does not run `gh pr merge` itself.
