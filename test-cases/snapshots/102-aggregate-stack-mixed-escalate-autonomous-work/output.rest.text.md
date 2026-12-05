# owner/repo stack #40 — actionable

anchor PR #403 · 3 layers · mode `summary`
nextAction: shepherd

## Layers

- PR #401: Human handoff — not mergeable (`draft`)
  - OPEN · draft · base `main`
  - transport `rest`
  - unavailable `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
  - unavailable `viewerAuthorization`: REST does not expose viewer capability fields
  - unavailable `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
  - unavailable `mergeQueue`: REST does not expose queue membership, entry or removal history
- PR #402: Independent review work — mergeable, no READY receipt yet · owned
  - OPEN · base `foundation`
  - transport `rest`
  - unavailable `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
  - unavailable `viewerAuthorization`: REST does not expose viewer capability fields
  - unavailable `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
  - unavailable `mergeQueue`: REST does not expose queue membership, entry or removal history
- PR #403: Pending CI — not mergeable (`checks-in-progress`) · owned
  - OPEN · base `review-work` · 1 in progress
  - transport `rest`
  - unavailable `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
  - unavailable `viewerAuthorization`: REST does not expose viewer capability fields
  - unavailable `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
  - unavailable `mergeQueue`: REST does not expose queue membership, entry or removal history

## Instructions

1. #401 has work but is not listed after `stack`, so this command starts no session for it. "Not listed" is about this command line, not authorship. If you opened it, or the user asked you to shepherd it, run `pr-shepherd stack https://github.com/owner/repo/pull/401 https://github.com/owner/repo/pull/402 https://github.com/owner/repo/pull/403 --until-terminal --transport rest` instead (or, only if every layer of this stack is yours, `pr-shepherd stack "owner/repo#40" --until-terminal --transport rest`) and follow that output rather than the steps below. Otherwise do not run a session for it.
2. Start one concurrent one-PR session per command below; none for layers without one.
3. Run `pr-shepherd https://github.com/owner/repo/pull/402 --until-terminal --layers 401:1:u:foundation,402:2:o:review-work,403:3:o:pending-ci`.
4. Run `pr-shepherd https://github.com/owner/repo/pull/403 --until-terminal --layers 401:1:u:foundation,402:2:o:review-work,403:3:o:pending-ci`.
5. Branch updates: #401 is not listed after `stack`, so this command must not rebase or push it. A `gh stack rebase` or `gh stack push` printed by a one-PR session covers the whole stack, so do not run it as printed. No listed layer sits below the first unlisted layer (#401), so no listed branch can be restacked without rewriting it. Do not rebase or push; report that the listed layers wait on #401, which this command does not list.
6. After the selected one-PR sessions, rerun `pr-shepherd stack https://github.com/owner/repo/pull/402 https://github.com/owner/repo/pull/403 --until-terminal --transport rest`. Keep watching until every layer is terminal.
