import { withPrFileLock } from "./pr-file-lock.mts";

type Key = { owner: string; repo: string; pr: number };

/** The lock's file name inside a PR's state directory. */
export const MERGE_REQUEST_LOCK_FILE = "merge-request.lock";

/**
 * Runs `fn` while this process exclusively owns the PR's merge-request state, so claiming,
 * superseding, and retiring a request are each one step to every other `apply merge`. The lock
 * covers local file work only, never a GitHub call, so the bounded wait is short (about 1s).
 * Returns `onBusy()` when a live holder keeps it.
 */
export function withMergeRequestLock<T>(
  key: Key,
  fn: () => Promise<T>,
  onBusy: () => T,
): Promise<T> {
  return withPrFileLock(key, MERGE_REQUEST_LOCK_FILE, { attempts: 40, retryMs: 25 }, fn, onBusy);
}

/**
 * Runs `fn` while holding the merge-request lock of every listed PR, acquired in order, so no
 * request is between its generation check and its write. Returns the first PR whose lock stays
 * busy, whatever its holder, instead of running `fn`.
 */
export async function withMergeRequestLocks<T>(
  keys: readonly Key[],
  fn: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; busy: Key }> {
  const [key, ...rest] = keys;
  if (!key) return { ok: true, value: await fn() };
  return withMergeRequestLock<{ ok: true; value: T } | { ok: false; busy: Key }>(
    key,
    () => withMergeRequestLocks(rest, fn),
    () => ({ ok: false, busy: key }),
  );
}
