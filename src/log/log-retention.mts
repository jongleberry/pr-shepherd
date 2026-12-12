/**
 * Keeps the per-worktree debug logs bounded (issue 975). The state directory often sits on a
 * tmpfs, and nothing else removes a log: a busy worktree's log grows with every request, and a
 * deleted worktree's log is never written or removed again.
 */
import {
  closeSync,
  fstatSync,
  openSync,
  readdirSync,
  readSync,
  statSync,
  type Stats,
} from "node:fs";
import { join } from "node:path";
import {
  renameSyncGuarded as renameSync,
  unlinkSyncGuarded as unlinkSync,
  utimesSyncGuarded as utimesSync,
  writeFileSyncGuarded as writeFileSync,
} from "../state/guarded-fs.mts";

/** A log past this size is trimmed. */
export const LOG_MAX_BYTES = 8 * 1024 * 1024;
/** How much of the newest end a trim keeps. */
const LOG_KEEP_BYTES = 4 * 1024 * 1024;
/** A log not written for this long belongs to a worktree that is gone or idle, and is removed. */
const LOG_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Where an entry starts: a session header (`## <ISO time> — pr-shepherd`), a request entry
 * (`### #<n> `) or an output entry (`### Output (`). Logged bodies are fenced, so a bare `## ` line
 * can be part of a body.
 */
const ENTRY_HEADING =
  /\n(?:## \d{4}-\d{2}-\d{2}T[\d:.]+Z \xE2\x80\x94 pr-shepherd |### #\d+ |### Output \()/;

const TRIM_NOTE = `_Older entries were removed to keep this log under ${LOG_MAX_BYTES / 1024 / 1024} MiB._\n\n`;

/**
 * Keep the newest entries: the tail of the log from the first entry heading inside its last
 * `LOG_KEEP_BYTES` (from a line start when it holds none), written to a temporary file and renamed
 * over the log. Returns the log's size afterwards, 0 when there is no log yet. An entry another
 * process appends between the read and the rename is lost; a debug log accepts that.
 */
export function trimLog(path: string): number {
  let descriptor: number;
  try {
    descriptor = openSync(path, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  // Size and tail come from one open file: another process may rename a trimmed log over `path`.
  let log: Stats;
  let tail: Buffer;
  try {
    log = fstatSync(descriptor);
    if (log.size <= LOG_MAX_BYTES) return log.size;
    tail = Buffer.alloc(LOG_KEEP_BYTES);
    tail = tail.subarray(
      0,
      readSync(descriptor, tail, 0, LOG_KEEP_BYTES, log.size - LOG_KEEP_BYTES),
    );
  } finally {
    closeSync(descriptor);
  }
  // latin1 maps each byte to one character, so a match index is a byte offset.
  const text = tail.toString("latin1");
  const start = ENTRY_HEADING.exec(text)?.index ?? text.indexOf("\n");
  const kept = Buffer.concat([Buffer.from(TRIM_NOTE), tail.subarray(start + 1)]);
  const temporary = `${path}.${process.pid}.trim`;
  // The trimmed log keeps the log's permissions, and its times so the age limit still counts from
  // the last entry.
  writeFileSync(temporary, kept, { mode: log.mode & 0o777 });
  renameSync(temporary, path);
  utimesSync(path, log.atime, log.mtime);
  return kept.length;
}

/**
 * Remove the other logs in `directory`, and temporary files a crashed trim left, last written more
 * than `LOG_MAX_AGE_MS` ago. Trim the other logs that are past `LOG_MAX_BYTES`, so a worktree that
 * stopped running Shepherd does not keep a large log for the whole age limit.
 */
export function pruneStaleLogs(directory: string, current: string, now = Date.now()): void {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (!(name.endsWith(".md") || name.endsWith(".trim")) || path === current) continue;
    try {
      if (now - statSync(path).mtimeMs > LOG_MAX_AGE_MS) unlinkSync(path);
      else if (name.endsWith(".md")) trimLog(path);
    } catch {
      // Another process removed or replaced it first.
    }
  }
}
