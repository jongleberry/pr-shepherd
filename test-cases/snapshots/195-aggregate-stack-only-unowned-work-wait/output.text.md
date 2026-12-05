# vouchington/vouchington stack #2622 — timeout

anchor PR #2621 · 2 layers · mode `summary`
nextAction: wait

## Layers

- PR #2620: layer 1 — not mergeable (`review-work`)
  - OPEN · base `main` · 3 actionable
- PR #2621: layer 2 — shepherded · mergeable · owned
  - OPEN · base `layer-1`

## Instructions

1. #2620 has work but is not listed after `stack`, so this command starts no session for it. "Not listed" is about this command line, not authorship. If you opened it, or the user asked you to shepherd it, run `pr-shepherd stack https://github.com/vouchington/vouchington/pull/2620 https://github.com/vouchington/vouchington/pull/2621 --until-terminal` instead (or, only if every layer of this stack is yours, `pr-shepherd stack "vouchington/vouchington#2622" --until-terminal`) and follow that output rather than the steps below. Otherwise do not run a session for it.
2. No listed layer needs a session. The remaining work is on layers this command does not list. Recheck at the configured polling cadence; Shepherd escalates `stall-timeout` if the stack does not change.
