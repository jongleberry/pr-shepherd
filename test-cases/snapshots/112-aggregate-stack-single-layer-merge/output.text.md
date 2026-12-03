# owner/repo stack #50 — actionable

anchor PR #501 · 1 layers · mode `summary`
stackMergeable: true
nextAction: merge

## Layers

- PR #501: Verified single layer — shepherded · mergeable
  - OPEN · base `main`

## Instructions

1. Run `pr-shepherd apply merge https://github.com/owner/repo/pull/501 --require-sha 5011111111111111111111111111111111111111 --merge-action default --expected-stack '{"number":50,"baseRefName":"main","prefix":[{"pr":501,"headRefName":"single","headRefOid":"5011111111111111111111111111111111111111","baseRefName":"main"}]}' --transport rest` to request merging PR #501 alone of native stack #50. One command lands every listed layer. Do not merge the layers one at a time with `gh pr merge`, and do not rebase or push between layers; GitHub retargets the remaining layers itself. If status is `pending`, rerun that command at the configured cadence to resume its UUID. `enqueued` is not merged. Shepherd revalidates every open lower layer's READY receipt before submission.
2. After the merge attempt, rerun `pr-shepherd stack "owner/repo#50" --until-terminal --merge`; GitHub retargets the next layer onto `main`. Shepherd any layer that GitHub rejects or ejects.
