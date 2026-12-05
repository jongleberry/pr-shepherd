# owner/repo stack #65 — actionable

anchor PR #651 · 2 layers · mode `summary`
nextAction: shepherd

## Layers

- PR #651: Add the API client — not mergeable (`failing-checks`) · author `@octo-dev` · owned
  - OPEN · base `main` · 3 failing
  - transport `rest`
  - unavailable `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
  - unavailable `viewerAuthorization`: REST does not expose viewer capability fields
  - unavailable `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
  - unavailable `mergeQueue`: REST does not expose queue membership, entry or removal history
- PR #652: Retry API calls — not mergeable (`failing-checks`) · author `@octo-dev`
  - OPEN · base `feat/api-client` · 1 failing
  - transport `rest`
  - unavailable `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
  - unavailable `viewerAuthorization`: REST does not expose viewer capability fields
  - unavailable `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
  - unavailable `mergeQueue`: REST does not expose queue membership, entry or removal history

## Instructions

1. #652 has work but is not listed after `stack`, so this command starts no session for it. "Not listed" is about this command line, not authorship. If you opened it, or the user asked you to shepherd it, run `pr-shepherd stack https://github.com/owner/repo/pull/651 https://github.com/owner/repo/pull/652 --until-terminal --transport rest` instead (or, only if every layer of this stack is yours, `pr-shepherd stack "owner/repo#65" --until-terminal --transport rest`) and follow that output rather than the steps below. Otherwise do not run a session for it.
2. Start one concurrent one-PR session per command below; none for layers without one.
3. Run `pr-shepherd https://github.com/owner/repo/pull/651 --until-terminal --layers 651:1:o:feat%2Fapi-client,652:2:u:feat%2Fapi-retries`.
4. Branch updates: #652 is not listed after `stack`, so this command must not rebase or push it. A `gh stack rebase` or `gh stack push` printed by a one-PR session covers the whole stack, so do not run it as printed. Instead, stop at the first unlisted layer (#652): check out `feat/api-client` (PR #651), run `gh stack rebase --downstack`, then push only the listed branches (`feat/api-client`) with `git push --force-with-lease <push-remote> <branch>` (substitute this repository's push remote for `<push-remote>`, the remote `gh stack push` uses). Listed layers above #652 cannot be restacked this way. After the update, #652 (and anything above) will be stale: tell the user it needs a restack by whoever shepherds it.
5. After the selected one-PR sessions, rerun `pr-shepherd stack https://github.com/owner/repo/pull/651 --until-terminal --transport rest`. Keep watching until every layer is terminal.
