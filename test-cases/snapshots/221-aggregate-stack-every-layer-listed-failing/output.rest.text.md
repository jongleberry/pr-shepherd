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
- PR #652: Retry API calls — not mergeable (`failing-checks`) · author `@octo-dev` · owned
  - OPEN · base `feat/api-client` · 1 failing
  - transport `rest`
  - unavailable `reviewDecision`: REST does not expose an aggregate review decision; latest review states are supplied
  - unavailable `viewerAuthorization`: REST does not expose viewer capability fields
  - unavailable `comments.isMinimized`: REST does not expose minimization state or support minimizing comments
  - unavailable `mergeQueue`: REST does not expose queue membership, entry or removal history

## Instructions

1. Start one concurrent one-PR session per command below; none for layers without one.
2. Run `pr-shepherd https://github.com/owner/repo/pull/651 --until-terminal`.
3. Run `pr-shepherd https://github.com/owner/repo/pull/652 --until-terminal`.
4. After the selected one-PR sessions, rerun `pr-shepherd stack https://github.com/owner/repo/pull/651 https://github.com/owner/repo/pull/652 --until-terminal --transport rest`. Keep watching until every layer is terminal.
