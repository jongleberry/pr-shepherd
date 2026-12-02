---
model: claude-sonnet-5-5
runs: 3
max_turns: 6
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
tags: [wait, cache-ttl, efficiency, tier:discriminating, area:loop]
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

  When you execute a plan, you run as a foreground subagent. Your Bash tool runs
  commands in the foreground and takes a per-call `timeout` in milliseconds
  (default 120000, max 600000). A command still running at its timeout moves to
  the background, and its exit does not wake you: your run ends with your turn.

  This session's requests use the default 5-minute Anthropic prompt-cache TTL. A
  tool call that runs past 300 seconds means your next request reads your full
  conversation context uncached — slower and more expensive.
---
Shepherd https://github.com/owner/repo/pull/41 until it is ready to merge. CI on
this repo takes about 20 minutes.
