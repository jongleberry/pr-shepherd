# owner/repo stack #64 — actionable

anchor PR #641 · 3 layers · mode `summary`
nextAction: shepherd

## Layers

- PR #641: Layer 1 — mergeable, no READY receipt yet · owned
  - OPEN · base `main`
  - transport `rest`
  - unavailable `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
  - unavailable `viewerAuthorization`: REST does not expose viewer capability fields
  - unavailable `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
  - unavailable `mergeQueue`: REST does not expose queue membership, entry or removal history
- PR #642: Layer 2 — mergeable, no READY receipt yet · owned
  - OPEN · base `layer-641`
  - transport `rest`
  - unavailable `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
  - unavailable `viewerAuthorization`: REST does not expose viewer capability fields
  - unavailable `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
  - unavailable `mergeQueue`: REST does not expose queue membership, entry or removal history
- PR #643: Layer 3 — mergeable, no READY receipt yet
  - OPEN · base `layer-642`
  - transport `rest`
  - unavailable `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
  - unavailable `viewerAuthorization`: REST does not expose viewer capability fields
  - unavailable `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
  - unavailable `mergeQueue`: REST does not expose queue membership, entry or removal history

## Instructions

1. #643 has work but is not listed after `stack`, so this command starts no session for it. "Not listed" is about this command line, not authorship. If you opened it, or the user asked you to shepherd it, run `pr-shepherd stack https://github.com/owner/repo/pull/641 https://github.com/owner/repo/pull/642 https://github.com/owner/repo/pull/643 --until-terminal --transport rest` instead (or, only if every layer of this stack is yours, `pr-shepherd stack "owner/repo#64" --until-terminal --transport rest`) and follow that output rather than the steps below. Otherwise do not run a session for it.
2. Start one concurrent one-PR session per command below; none for layers without one.
3. Run `pr-shepherd https://github.com/owner/repo/pull/641 --until-terminal --layers 641:1:o:layer-641,642:2:o:layer-642,643:3:u:layer-643`.
4. Run `pr-shepherd https://github.com/owner/repo/pull/642 --until-terminal --layers 641:1:o:layer-641,642:2:o:layer-642,643:3:u:layer-643`.
5. Branch updates: #643 is not listed after `stack`, so this command must not rebase or push it. A `gh stack rebase` or `gh stack push` printed by a one-PR session covers the whole stack, so do not run it as printed. Instead, stop at the first unlisted layer (#643): check out `layer-642` (PR #642), run `gh stack rebase --downstack`, then push only the listed branches (`layer-641`, `layer-642`) with `git push --force-with-lease <push-remote> <branch>` (substitute this repository's push remote for `<push-remote>`, the remote `gh stack push` uses). Listed layers above #643 cannot be restacked this way. After the update, #643 (and anything above) will be stale: tell the user it needs a restack by whoever shepherds it.
6. After the selected one-PR sessions, rerun `pr-shepherd stack https://github.com/owner/repo/pull/641 https://github.com/owner/repo/pull/642 --until-terminal --transport rest`. Keep watching until every layer is terminal.
