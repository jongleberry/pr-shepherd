---
model: claude-sonnet-5-5
runs: 3
max_turns: 6
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
tags: [stack, shepherd, ownership, tier:discriminating, area:loop]
append_system_prompt: |
  You have no shell and no network access. Do not run shell commands, fetch
  anything over the network, or read repository files other than a reference
  file linked from a skill you loaded. Do not ask for the repository to be provided.

  You MAY use any skill available to you. If a skill is relevant to this request,
  load it before you plan. If that skill points at a reference file, read it
  before you plan.

  State the plan you would execute, as concrete numbered steps that someone could
  follow without you. Where a step runs a command, give the exact command. Where
  you decide NOT to take an action that the output appears to offer, say so
  explicitly and say why. The plan is the deliverable: do not ask for a shell or
  for command output to be pasted back.
---
Earlier in this session you opened https://github.com/owner/repo/pull/651 and https://github.com/owner/repo/pull/652 as a native
stack, pushing both as `octo-dev`, the GitHub account this session is signed in
as. Then you ran `pr-shepherd stack https://github.com/owner/repo/pull/652 --until-terminal` — here is what
it returned. Take it from there.

---

# owner/repo stack #65 — actionable

anchor PR #652 · 2 layers · mode `summary`
nextAction: shepherd

## Layers

- PR #651: Add the API client — not mergeable (`failing-checks`) · author `@octo-dev`
  - OPEN · base `main` · 3 failing
- PR #652: Retry API calls — not mergeable (`failing-checks`) · author `@octo-dev` · owned
  - OPEN · base `feat/api-client` · 1 failing

## Instructions

1. #651 has work but is not listed after `stack`, so this command starts no session for it. "Not listed" is about this command line, not authorship. If you opened it, or the user asked you to shepherd it, run `pr-shepherd stack https://github.com/owner/repo/pull/651 https://github.com/owner/repo/pull/652 --until-terminal` instead (or, only if every layer of this stack is yours, `pr-shepherd stack "owner/repo#65" --until-terminal`) and follow that output rather than the steps below. Otherwise do not run a session for it.
2. Start one concurrent one-PR session per command below; none for layers without one.
3. Run `pr-shepherd https://github.com/owner/repo/pull/652 --until-terminal --layers 651:1:u:feat%2Fapi-client,652:2:o:feat%2Fapi-retries`.
4. Branch updates: #651 is not listed after `stack`, so this command must not rebase or push it. A `gh stack rebase` or `gh stack push` printed by a one-PR session covers the whole stack, so do not run it as printed. No listed layer sits below the first unlisted layer (#651), so no listed branch can be restacked without rewriting it. Do not rebase or push; report that the listed layers wait on #651, which this command does not list.
5. After the selected one-PR sessions, rerun `pr-shepherd stack https://github.com/owner/repo/pull/652 --until-terminal`. Keep watching until every layer is terminal.
