# Waiting

Apply when picking how to wait for Shepherd. Choose by what your host does when a command exits.

1. A background command's exit wakes you: run `pr-shepherd [PR ...] --until-terminal` (plus `--merge` when requested) as a background command, end the turn, and act on its output when it exits. Do not read or poll its output before then. Exit 10–16 is a Shepherd action, not a crash: read the output. Exit 64 and above is a command failure (75 is retryable): handle it as one.
2. No wake-up on exit (a foreground subagent, for example): run the bounded `pr-shepherd [PR ...]` in the foreground. Its `--timeout` (default 270s) covers the debounce, but one final tick can run past it. Keep it at least 30s below the smaller of your command-time limit and, when your host states one, your prompt-cache TTL, to leave room for that tick: the default fits a 5-minute TTL, and a longer TTL lets you raise it (for example 9m under a 10-minute command limit). When the tool allows, set its own timeout at least 30s above the poll's `--timeout`. If your command-time limit is too short for that margin (under about a minute), pass `--timeout 1s --interval 60s --debounce 0s` so each call is a single tick. On a non-terminal `WAIT` or `READY`, rerun the same command. Never background it and check its output on a loop.
3. Single ticks (cloud sessions, `iterate`): follow the "Event loop" playbook.
4. One watcher per selection: before starting Shepherd with different PRs or flags (such as adding `--merge`), stop the running one. Never run two on the same PR.
