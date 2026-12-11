# owner/repo stack #35 — actionable

anchor PR #342 · 2 layers · mode `summary`
stackMergeable: true
nextAction: merge

## Layers

- PR #341: Verified foundation — shepherded · mergeable
  - OPEN · merge queue not required · base `main`
- PR #342: Verified child — shepherded · mergeable
  - OPEN · base `foundation`

## Instructions

1. Run `pr-shepherd apply merge https://github.com/owner/repo/pull/342 --require-sha e222222222222222222222222222222222222222 --merge-action direct_merge --method squash --expected-stack '{"number":35,"baseRefName":"main","prefix":[{"pr":341,"headRefName":"foundation","headRefOid":"e111111111111111111111111111111111111111","baseRefName":"main"},{"pr":342,"headRefName":"child","headRefOid":"e222222222222222222222222222222222222222","baseRefName":"foundation"}]}' --transport rest` to request merging PRs #341, #342 of native stack #35. One command lands every listed layer. Do not merge the layers one at a time with `gh pr merge`, and do not rebase or push between layers; GitHub retargets the remaining layers itself. If status is `pending`, rerun that command at the configured cadence to resume its UUID. `enqueued` is not merged. Shepherd revalidates every open lower layer's READY receipt before submission. GitHub binds the request only to PR #342's head `e222222222222222222222222222222222222222`. Shepherd re-reads #341 right before submitting and on each pending resume, but cannot stop a push to it after that, so push nothing to #341 while that request can still merge: until the layers merge, or GitHub shows the request is gone (for example the merge queue ejected the layer).
2. After the merge attempt, rerun `pr-shepherd stack "owner/repo#35" --until-terminal --merge`; GitHub retargets the next layer onto `main`. Shepherd any layer that GitHub rejects or ejects.
