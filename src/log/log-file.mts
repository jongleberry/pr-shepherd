/**
 * Append-only per-worktree markdown log.
 *
 * Log path: $PR_SHEPHERD_STATE_DIR/<owner>/<repo>/worktrees/<basename>-<sha8>.md
 *
 * Always-on by default. Set PR_SHEPHERD_LOG_DISABLED=1 or CI=true to disable. A log past
 * `LOG_MAX_BYTES` is trimmed to its newest entries, and the other worktrees' logs not written for
 * `LOG_MAX_AGE_MS` are removed (`log-retention.mts`).
 * Write failures flip an internal disabled flag so the CLI never crashes because
 * logging failed.
 */

import {
  appendFileSyncGuarded as appendFileSync,
  mkdirSyncGuarded as mkdirSync,
} from "../state/guarded-fs.mts";
import { dirname, join } from "node:path";
import { resolveRepoStateDir } from "../state/base.mts";
import { getWorktreeKey } from "../util/worktree.mts";
import { LOG_MAX_BYTES, pruneStaleLogs, trimLog } from "./log-retention.mts";

function computeDisabled(): boolean {
  if (process.env["PR_SHEPHERD_LOG_DISABLED"] === "1") return true;
  const ci = process.env["CI"];
  return ci !== undefined && ci !== "" && ci !== "0" && ci !== "false";
}

let _disabled = computeDisabled();

let _logPath: string | null = null;
/** The log's size as this process last knew it; other processes may append too. */
let _logBytes = 0;
let _entryCounter = 0;

/** Returns the next monotonically-increasing entry number for the current session. */
export function nextEntry(): number {
  return ++_entryCounter;
}

interface RepoKey {
  owner: string;
  repo: string;
}

export function getLogFilePath(key: RepoKey): string {
  // Worktree key injected at init time; fall back to "unknown" if not yet set.
  const wkey = _worktreeKey ?? "unknown";
  return join(resolveRepoStateDir(key), "worktrees", `${wkey}.md`);
}

let _worktreeKey: string | null = null;

/**
 * Initialize the log for this process. Must be called before appendEntry().
 * Silently disables logging on any error (no git repo, bad repo name, etc.).
 */
export async function initLog(repoKey: RepoKey): Promise<string | null> {
  if (_disabled) return null;
  try {
    _worktreeKey = await getWorktreeKey();
    const path = getLogFilePath(repoKey);
    mkdirSync(dirname(path), { recursive: true });
    _logPath = path;
    keepBounded(() => {
      pruneStaleLogs(dirname(path), path);
      _logBytes = trimLog(path);
    });
    return path;
  } catch {
    _disabled = true;
    return null;
  }
}

/** Append a pre-formatted markdown chunk to the log. No-op if disabled. */
export function appendEntry(markdown: string): void {
  if (_disabled || _logPath === null) return;
  try {
    appendFileSync(_logPath, markdown);
  } catch (e) {
    process.stderr.write(`pr-shepherd: log write failed (disabling log): ${String(e)}\n`);
    _disabled = true;
    return;
  }
  _logBytes += Buffer.byteLength(markdown);
  // A long-lived process (the MCP server) keeps appending after init, so the cap is checked here.
  if (_logBytes > LOG_MAX_BYTES) {
    const path = _logPath;
    keepBounded(() => {
      _logBytes = trimLog(path);
    });
  }
}

/** Retention is best effort: a failure leaves the log as it is and keeps logging on. */
function keepBounded(run: () => void): void {
  try {
    run();
  } catch {
    _logBytes = 0;
  }
}

/** Resolve the log path without initializing (for the log-file subcommand). */
export async function resolveLogPath(repoKey: RepoKey): Promise<string> {
  const wkey = await getWorktreeKey();
  return join(resolveRepoStateDir(repoKey), "worktrees", `${wkey}.md`);
}

/** Exposed for tests to reset module state. */
export function _resetLogState(): void {
  _disabled = computeDisabled();
  _logPath = null;
  _logBytes = 0;
  _worktreeKey = null;
  _entryCounter = 0;
}
