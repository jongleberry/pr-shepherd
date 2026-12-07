import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { runReadOnly } from "../execution-context.mts";
import { resolvePrStatePath } from "./base.mts";
import {
  acquireLockAt,
  holderFor,
  isStale,
  parseHolder,
  readHolder,
  releaseLockAt,
  releaseOnExit,
  type LockHolder,
} from "./pid-lock.mts";

export interface WatchRepo {
  owner: string;
  name: string;
}

export interface WatchHolder extends LockHolder {
  pr: number;
}

export type AcquireResult = { acquired: true } | { acquired: false; holder: WatchHolder };

const LOCK_FILE = "watch.lock.json";
const GUARD_FILE = "watch.lock.guard";
const held = new Map<string, { repo: WatchRepo; pr: number }>();

const keyOf = (repo: WatchRepo, pr: number): string => `${repo.owner}/${repo.name}#${pr}`;

const pathFor = (repo: WatchRepo, pr: number, file = LOCK_FILE): string =>
  resolvePrStatePath({ owner: repo.owner, repo: repo.name, pr }, file);

/** Claims the per-PR watcher lock, taking it over from a dead or PID-reused holder. */
export function acquireWatchLock(repo: WatchRepo, pr: number, flags: string[]): AcquireResult {
  const path = pathFor(repo, pr);
  mkdirSync(dirname(path), { recursive: true });
  const result = acquireLockAt(
    path,
    pathFor(repo, pr, GUARD_FILE),
    holderFor<{ pr: number }>(flags, { pr }) as WatchHolder,
    `watch lock for PR #${pr}`,
  );
  if (result.acquired) track(repo, pr);
  return result;
}

/**
 * Per-tick ownership check for a PR this process holds: one file read when the lock is still ours.
 * A missing or unreadable file is recreated (an `admin clean` may have removed the directory), a
 * stale holder is taken over, and a live other holder is left untouched and returned as lost.
 */
export function verifyWatchLock(repo: WatchRepo, pr: number, flags: string[]): AcquireResult {
  if (readHolder<WatchHolder>(pathFor(repo, pr))?.pid === process.pid) return { acquired: true };
  const result = acquireWatchLock(repo, pr, flags);
  if (!result.acquired) held.delete(keyOf(repo, pr));
  return result;
}

export type WatcherInspection =
  | { state: "none" }
  | { state: "live"; holder: WatchHolder }
  | { state: "unreadable" };

/** Read-only: creates nothing, takes no lock. Absent file or dead holder is `none`; unreadable is not. */
export function inspectWatcher(repo: WatchRepo, pr: number): WatcherInspection {
  // The read-only scope keeps state resolution from creating the shared state directory.
  return runReadOnly((): WatcherInspection => {
    let raw: string;
    try {
      raw = readFileSync(pathFor(repo, pr), "utf8");
    } catch (error) {
      // Only an absent path proves no lock; EACCES and the like may hide one.
      const code = (error as NodeJS.ErrnoException).code;
      return code === "ENOENT" || code === "ENOTDIR" ? { state: "none" } : { state: "unreadable" };
    }
    const holder = parseHolder(raw, true) as WatchHolder | undefined;
    if (!holder) return { state: "unreadable" };
    return isStale(holder) ? { state: "none" } : { state: "live", holder };
  });
}

/** Removes this process's lock for `pr`; another process's lock is never touched. */
export function releaseWatchLock(repo: WatchRepo, pr: number): void {
  held.delete(keyOf(repo, pr));
  releaseLockAt(pathFor(repo, pr));
}

export function releaseAllWatchLocks(): void {
  for (const { repo, pr } of held.values()) releaseWatchLock(repo, pr);
}

function track(repo: WatchRepo, pr: number): void {
  held.set(keyOf(repo, pr), { repo, pr });
  releaseOnExit(releaseAllWatchLocks);
}
