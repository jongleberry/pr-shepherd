export const WATCH_STATUS_USAGE = `pr-shepherd admin watch-status

Report whether a live pr-shepherd process watches a pull request. Read-only: it reads the
watcher lock only, starts no watcher, takes no lock, polls nothing, and makes no GitHub call.

Usage:
  pr-shepherd admin watch-status <PR> [--format text|json]

Arguments:
  PR                   A number, owner/repo#number, or a GitHub pull request URL. Required;
                       the current branch's pull request is not inferred.

Flags:
  --format text|json   Output Markdown text or JSON. Default: text.
  --help, -h           Print this help and exit before any I/O.

Exit code: 17 when a live pr-shepherd watches the PR, 0 when none does, 65 when the lock file
exists but is unreadable or not a valid lock (whether a watcher is live is then unknown; JSON
prints "unreadable": true and no "watched"), 64 on a usage error.
A lock whose process is gone counts as no watcher. Single-tick commands (iterate, apply, MCP)
and cloud sessions take no lock, so they never show as watching.`;
