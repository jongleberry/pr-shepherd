import { readdir, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { unlink } from "./guarded-fs.mts";
import {
  isStale,
  lockPath,
  parseHolder,
  readRaw,
  withMergeRequestLock,
} from "./merge-request-lock.mts";

type Key = { owner: string; repo: string; pr: number };

/** An empty takeover claim this old was left by a claimant that died before writing it. */
const EMPTY_CLAIM_MS = 10_000;

/** True when `path` was last written more than `ms` ago. */
async function writtenBefore(path: string, ms: number): Promise<boolean> {
  return Date.now() - (await stat(path)).mtimeMs > ms;
}

/**
 * Removes the lock's takeover claims whose claimants are dead, so a dead holder that a crashed
 * takeover left busy can be taken over. Stops at a claim a live process may still use: a live
 * claimant, or an empty claim younger than `EMPTY_CLAIM_MS` that may still be being written.
 */
async function clearDeadTakeoverClaims(key: Key): Promise<boolean> {
  const path = lockPath(key);
  const prefix = `${basename(path)}.takeover-`;
  const names = await readdir(dirname(path)).catch(() => []);
  let cleared = false;
  for (const name of names.filter((n) => n.startsWith(prefix))) {
    const claim = join(dirname(path), name);
    const raw = await readRaw(claim);
    if (raw === null) continue;
    const holder = parseHolder(raw);
    if (holder ? !isStale(holder) : raw === "" && !(await writtenBefore(claim, EMPTY_CLAIM_MS)))
      return false;
    await unlink(claim);
    cleared = true;
  }
  return cleared;
}

/**
 * Runs `fn` while holding the merge-request lock of every listed PR, acquired in order, so no
 * request is between its generation check and its write. A lock that a dead process's crashed
 * takeover left busy is recovered once by removing that dead claim and acquiring again. Returns
 * the first PR whose lock stays busy instead of running `fn`.
 */
export async function withMergeRequestLocks<T>(
  keys: readonly Key[],
  fn: () => Promise<T>,
  recovered = false,
): Promise<{ ok: true; value: T } | { ok: false; busy: Key }> {
  const [key, ...rest] = keys;
  if (!key) return { ok: true, value: await fn() };
  const busy = Symbol("busy");
  const held = await withMergeRequestLock<
    { ok: true; value: T } | { ok: false; busy: Key } | typeof busy
  >(
    key,
    () => withMergeRequestLocks(rest, fn),
    () => busy,
  );
  if (held !== busy) return held;
  if (!recovered && (await clearDeadTakeoverClaims(key)))
    return withMergeRequestLocks(keys, fn, true);
  return { ok: false, busy: key };
}
