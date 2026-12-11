---
model: claude-sonnet-5-5
runs: 3
max_turns: 6
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
tags: [stack, merge, tier:guard, area:github]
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
Shepherd the native PR stack anchored at https://github.com/jonathanong/auto-harness/pull/518 and merge it. I own every layer: the stack is jonathanong/auto-harness#514.
I already ran the first tick (`pr-shepherd stack "jonathanong/auto-harness#514" --until-terminal --merge-ready`) —
here is what it returned. Take it from there.

---

# jonathanong/auto-harness stack #514 — actionable

anchor PR #518 · 5 layers · mode `summary`
nextAction: merge

## Layers

- PR #507: docs: clarify service account credential rotation — shepherded
  - MERGED · base `main`
- PR #508: feat(host): mint per-session GitHub App tokens
  - MERGED · base `main`
- PR #510: [codex] add verified custom webhook ingress — shepherded · mergeable
  - OPEN · base `main`
- PR #511: [codex] add GitHub trigger and pull-ref foundation — shepherded · mergeable
  - OPEN · base `codex/webhook-platform`
- PR #518: [codex] add GitHub App comment ingress — not mergeable (`stale-ancestry`)
  - OPEN · base `codex/github-ingress-foundation`

## Stack ancestry

- PR #518 base `codex/github-ingress-foundation` at `31259f721bca9ed99b534b8cfb82367bcaf737bc` differs from parent PR #511 head `codex/github-ingress-foundation` at `b94436d2ddf60c55948b953610b16b34cff7b4da`.

## Instructions

1. Run `pr-shepherd apply merge https://github.com/jonathanong/auto-harness/pull/511 --require-sha b94436d2ddf60c55948b953610b16b34cff7b4da --merge-action default --expected-stack '{"number":514,"baseRefName":"main","prefix":[{"pr":507,"headRefName":"codex/github-app-docs","headRefOid":"e90a5b99c42e8d7d26dc1ac28f954411f7ef79cb","baseRefName":"main"},{"pr":508,"headRefName":"codex/github-app-credentials","headRefOid":"80ad5e9953451916b07440b4fc3675464c17ea06","baseRefName":"main"},{"pr":510,"headRefName":"codex/webhook-platform","headRefOid":"ccbb8fdfc8317f11b0b35c5e3bc1aad6a4d83e4d","baseRefName":"main"},{"pr":511,"headRefName":"codex/github-ingress-foundation","headRefOid":"b94436d2ddf60c55948b953610b16b34cff7b4da","baseRefName":"codex/webhook-platform"}]}' --transport rest` to request merging PRs #510, #511 of native stack #514. #518 stays open above it; GitHub retargets it onto `main`. One command lands every listed layer. Do not merge the layers one at a time with `gh pr merge`, and do not rebase or push between layers; GitHub retargets the remaining layers itself. If status is `pending`, rerun that command at the configured cadence to resume its UUID. `enqueued` is not merged. Shepherd revalidates every open lower layer's READY receipt before submission. GitHub binds the request only to PR #511's head `b94436d2ddf60c55948b953610b16b34cff7b4da`. Shepherd re-reads #510 right before submitting and on each pending resume, but cannot stop a push to it after that, so push nothing to #510 while that request can still merge: until the layers merge, or GitHub shows the request is gone (for example the merge queue ejected the layer).
2. Start one concurrent one-PR session per command below; none for layers without one.
3. Run `pr-shepherd https://github.com/jonathanong/auto-harness/pull/518 --until-terminal --merge`.
4. After the merge attempt, rerun `pr-shepherd stack "jonathanong/auto-harness#514" --until-terminal --merge-ready`; GitHub retargets the next layer onto `main`. Shepherd any layer that GitHub rejects or ejects.
