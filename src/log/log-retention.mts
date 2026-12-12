/**
 * Keeps the per-worktree debug logs bounded (issue 975). The state directory often sits on a
 * tmpfs, and nothing else removes a log: a busy worktree's log grows with every request, and a
 * deleted worktree's log is never written or removed again.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  renameSyncGuarded as renameSync,
  unlinkSyncGuarded as unlinkSync,
  writeFileSyncGuarded as writeFileSync,
} from "../state/guarded-fs.mts";

/** A log past this size is trimmed. */
export const LOG_MAX_BYTES = 8 * 1024 * 1024;
/** How much of the newest end a trim keeps. */
export const LOG_KEEP_BYTES = 4 * 1024 * 1024;
/** A log not written for this long belongs to a worktree that is gone or idle, and is removed. */
export const LOG_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export const TRIM_NOTE = `_Older entries were removed to keep this log under ${LOG_MAX_BYTES / 1024 / 1024} MiB._\n\n`;

/**
 * Keep the newest entries: the tail of the log from the first entry heading inside its last
 * `LOG_KEEP_BYTES`, written to a temporary file and renamed over the log. Returns the log's size
 * afterwards, 0 when there is no log yet.
 */
export function trimLog(path: string): number {
  let size: number;
  try {
    size = statSync(path).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  if (size <= LOG_MAX_BYTES) return size;
  const content = readFileSync(path);
  const tail = content.subarray(content.length - LOG_KEEP_BYTES);
  const heading = tail.indexOf("\n## ");
  const kept = Buffer.concat([
    Buffer.from(TRIM_NOTE),
    heading === -1 ? tail : tail.subarray(heading + 1),
  ]);
  const temporary = `${path}.${process.pid}.trim`;
  writeFileSync(temporary, kept);
  renameSync(temporary, path);
  return kept.length;
}

/**
 * Remove the other logs in `directory`, and temporary files a crashed trim left, last written more
 * than `LOG_MAX_AGE_MS` ago.
 */
export function pruneStaleLogs(directory: string, current: string, now = Date.now()): void {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (!(name.endsWith(".md") || name.endsWith(".trim")) || path === current) continue;
    try {
      if (now - statSync(path).mtimeMs > LOG_MAX_AGE_MS) unlinkSync(path);
    } catch {
      // Another process removed or replaced it first.
    }
  }
}
