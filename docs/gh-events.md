# Event-driven waits with `gh event listen`

By default a poll waits on [`gh event listen`](https://cli.github.com/manual/gh_event_listen) between ticks instead of sleeping a fixed `poll.interval-seconds`. A push, a submitted review, or a finished check suite starts the next tick as soon as the interval allows. Quiet PRs tick less often.

This changes only when ticks happen. Each tick still reads the PR over GraphQL (or REST) as before, so output, JSON, exit codes, and mutations are unchanged. Events are wake signals; Shepherd never reads their payloads as state.

Set `events.source: none` to opt out, or `hook-harness` to use a [hook-harness relay](hook-harness.md) instead.

## How it works

1. A tick runs and returns `WAIT`.
2. For each watched PR, Shepherd subscribes and starts `gh event listen --follow` once, and keeps it running across waits. Until every watched PR's listener has printed `Listening for events.`, the wait sleeps `poll.interval-seconds` as with `events.source: none`, and the next tick reads anything from before the attach. The listeners listen for these events:
   - `com.github.pull_request.review.submitted.v1`
   - `com.github.pull_request.state.changed.v1`
   - `com.github.pull_request.head.changed.v1`
   - `com.github.pull_request.merge_conflict.v1`
   - `com.github.pull_request.check_suite.status.changed.v1`
3. Once every listener has attached, any event from a listener wakes the wait. So does a later `Listening for events.` line, which means `gh` reconnected; `gh` does not replay events it missed while disconnected.
4. The settle window, minimum gap, and deadlines are the same as for hook-harness ([hook-harness.md](hook-harness.md#how-it-works)). Ticks never start sooner than `poll.interval-seconds` after the previous one began.

While the listeners are healthy, a quiet wait lasts `events.gh-fallback-interval-seconds` (default 120, at most 86400), never less than `poll.interval-seconds`. The `gh` source has its own fallback because it misses more than hook-harness does (see [Limits](#limits)). A longer fallback means fewer ticks; a shorter one bounds how late an unannounced change is seen.

`gh` uses its own login (`gh auth login` or `GH_TOKEN`), not Shepherd's GitHub App token. Each watched PR needs one event subscription on that account, and accounts can hold a limited number. Shepherd lists the account's subscriptions first and reuses one for the same PR and the same five event types; otherwise it creates one (`gh event subscription create`) and listens on it with `gh event listen --subscription <id> --follow`.

## Subscription lifecycle

Other agents' `gh event listen` reuse the subscription for the same PR and event types, so Shepherd never deletes one while its PR is open.

- **Open PR:** when a PR leaves the poll, the poll ends, or Shepherd exits, it stops the listener and leaves the subscription in place. The final result then names it, so you can see what was left behind. Text prints one line per subscription, and JSON carries an `eventSubscriptions` array of `{ repo, pr, id }`. Both are omitted when nothing was left. See [actions.md](actions.md#event-subscriptions-left-in-place).

  ```
  **events** gh subscription `sub_abc` for #915 kept (PR open)
  ```

- **Merged or closed PR:** when a tick shows the PR `MERGED` or `CLOSED`, Shepherd deletes its subscriptions, once per PR, without waiting for `gh` to finish. If a listener used a subscription in this run, that one is deleted. If none did (the usual case for a final `--merge` run that sees `MERGED` on its first tick), Shepherd lists the account's subscriptions and deletes every one on that PR, whoever created it and whatever its event types. Before the run exits it waits up to 5 seconds for that list. A PR that is reopened and watched again is never deleted while it is open. Cleanup failures are silent. Once the source is off for the run, nothing is deleted, but a PR that ended is no longer reported as kept. A lookup that finishes after its PR ended records nothing and starts no listener, and deletes a subscription it had just created, unless the source is off by then. A kill or signal skips cleanup.
- **Unwatched:** a PR merged or closed while no Shepherd runs keeps its subscription until it expires after 24 hours, or until you run `pr-shepherd subscriptions prune`.

### `subscriptions prune`

```bash
pr-shepherd subscriptions prune [owner|owner/repo] [--format text|json]
```

Lists the account's subscriptions (`gh event subscription list --limit 1000`), reads the state of each distinct pull request they name with the configured GitHub transport, and deletes every subscription whose PR is merged or closed, whatever its event types. Subscriptions on open PRs, on PRs the account cannot read, and on anything that is not a pull request stay.

| Scope        | Covers                                           |
| ------------ | ------------------------------------------------ |
| none         | Every subscription on the account                |
| `owner`      | Every repository under that user or organization |
| `owner/repo` | One repository                                   |

Owner and repository names match case-insensitively. A URL, or a value with more than one slash, exits 64. Output lists each deleted subscription (`id`, repository, PR) and the number kept; JSON is `{ "deleted": [{ "repo", "pr", "id" }], "kept": N }`, plus `failed` (same shape) when `gh` could not delete one. It exits 69 when `gh` cannot list.

Only one prune runs per state directory. It holds a lock file, `subscriptions-prune.lock.json`, in the root of `$PR_SHEPHERD_STATE_DIR` (the same pid-lock mechanism as the [watch lock](cli-usage.md#polling), but not per repository or scope). Prunes that use different `$PR_SHEPHERD_STATE_DIR` values do not exclude each other. That is safe: a delete of a subscription that is already gone is harmless, so overlapping prunes only repeat work. While another prune holds it, a second one lists and deletes nothing, prints `another subscriptions prune is running (pid N)` (JSON `{ "busy": true, "pid": N }`), and exits 75, the retryable code. A lock whose process is dead is taken over, and the lock is released on exit and on `SIGINT`, `SIGTERM` and `SIGHUP`. It is shell-only, with no MCP tool.

## Fallback

When `gh` cannot subscribe, the poll does not fail. It notes the reason once and waits `poll.interval-seconds` between GraphQL ticks, as with `events.source: none`.

| What `gh` reports                                                                                                                               | Effect                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `gh` is not installed, has no `event` command, or is not logged in                                                                              | Off for the rest of the run; every listener is stopped                                         |
| `HTTP 403: Event subscriptions are not enabled for this account`                                                                                | Off for the rest of the run; every listener is stopped                                         |
| `HTTP 422: Subscription limit exceeded`                                                                                                         | Off for the rest of the run; every listener is stopped                                         |
| `HTTP 404` (the account cannot read the PR)                                                                                                     | That owner's PRs poll on plain intervals for the rest of the run                               |
| `HTTP 5xx`, `408` or `429` before attaching, a `gh` list or create that does not finish in 60 seconds, or a listener that exits after attaching | Unhealthy: that wait uses `poll.interval-seconds`, and the next wait starts the listener again |

Notes go to the per-worktree debug log, and to stderr with `--verbose`.

## Limits

- `gh` sends no event for PR conversation comments, review-thread replies that do not submit a review, pushes to the base branch, commit statuses (CI that reports through the Statuses API), check runs that start, or merge-queue branches. Those are seen at the next tick: within `events.gh-fallback-interval-seconds` while the event wait is active, otherwise within `poll.interval-seconds` or a longer quota wait.
- A check-suite event says one suite finished, not that CI is done. The tick reads all checks.
- Listeners start after the first tick, so at least the first wait is a plain sleep. A PR that joins an aggregate poll waits plainly again until its listener attaches.
- Events are only available for pull requests on `github.com`. Shepherd runs these `gh` commands with `GH_HOST=github.com`, so a `GH_HOST` set for GitHub Enterprise does not redirect them.
- If Shepherd is killed without running its exit handlers (for example `SIGKILL`), a listener may keep running until it next writes an event or its subscription expires.
- Single ticks (`iterate`, MCP, library, `CLAUDE_CODE_REMOTE=true`) never wait, so they ignore `events`.

See [configuration.md](configuration.md#events) for the keys.
