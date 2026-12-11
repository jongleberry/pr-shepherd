import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { dirname } from "node:path";
import { link, mkdir, rename, unlink, writeFile } from "./guarded-fs.mts";
import { resolvePrStatePath } from "./base.mts";
import { readProcessStart } from "./process-start.mts";

type Key = { owner: string; repo: string; pr: number };
interface Holder {
  pid: number;
  /** Opaque process start token; absent when it could not be read. */
  startedAt?: string;
  token: string;
}

/** How long `withPrFileLock` waits for a live holder before it gives up. */
export interface LockWait {
  attempts: number;
  retryMs: number;
}

let ownStartToken: { value: string | undefined } | undefined;
/** This process's start token, read once: reading it may spawn `ps`. */
function ownStart(): string | undefined {
  ownStartToken ??= { value: readProcessStart(process.pid) };
  return ownStartToken.value;
}

/** The lock's raw bytes, or null when there is no lock file. */
async function readRaw(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function parseHolder(raw: string): Holder | undefined {
  try {
    const parsed = JSON.parse(raw) as Partial<Holder>;
    return Number.isInteger(parsed.pid) && parsed.pid! > 0 && typeof parsed.token === "string"
      ? (parsed as Holder)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The watch lock's rule: only ESRCH, or a readable start time that differs, proves a dead holder. */
function isStale(holder: Holder): boolean {
  try {
    process.kill(holder.pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
  }
  if (!holder.startedAt) return false;
  const current = holder.pid === process.pid ? ownStart() : readProcessStart(holder.pid);
  return current !== undefined && current !== holder.startedAt;
}

/** Publishes the full holder atomically: the hard link fails with EEXIST while a lock exists. */
async function linkLock(path: string, mine: Holder): Promise<boolean> {
  const temporary = `${path}.${mine.token}.tmp`;
  await writeFile(temporary, JSON.stringify(mine));
  try {
    await link(temporary, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

/**
 * Replaces a dead or unparseable holder's lock without ever deleting a path by name. Only the one
 * process that exclusively creates the claim named for those exact bytes may replace them, so two
 * takeovers of one stale lock cannot both win; every lock carries a random token, so a newer lock
 * never shares that name. The claimant re-reads the lock and swaps its own holder in with one atomic
 * rename. Nothing else can change the path in between: a normal acquisition fails while the stale
 * lock exists, and only this claimant may replace it. A pause anywhere in this sequence therefore
 * cannot hand the lock to a second owner. A claimant that crashes before the rename leaves its
 * claim behind, so that lock stays busy (fail closed) until `pr-shepherd admin clean pr <N> --force`
 * removes the PR's state. A missing file is not taken over: the next link attempt claims it.
 */
async function takeOverIfStale(path: string, mine: Holder): Promise<boolean> {
  const seen = await readRaw(path);
  if (seen === null) return false;
  const holder = parseHolder(seen);
  if (holder && !isStale(holder)) return false;
  const claim = `${path}.takeover-${createHash("sha256").update(seen).digest("hex").slice(0, 32)}`;
  try {
    await writeFile(claim, JSON.stringify(mine), { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
  try {
    if ((await readRaw(path)) !== seen) return false;
    const temporary = `${path}.${mine.token}.takeover.tmp`;
    await writeFile(temporary, JSON.stringify(mine));
    await rename(temporary, path);
    return true;
  } finally {
    // This process created the claim, and the bytes it names are gone or were never the lock's.
    await unlink(claim).catch(() => {});
  }
}

/** One attempt. `admin clean` may move the PR directory away, so a vanished one is retried. */
async function attemptLock(path: string, mine: Holder): Promise<boolean> {
  try {
    await mkdir(dirname(path), { recursive: true });
    return (await linkLock(path, mine)) || (await takeOverIfStale(path, mine));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * Runs `fn` while this process exclusively owns the lock file `file` in the PR's state directory.
 * Another call in this process is excluded too: it finds the same live holder. A dead or
 * PID-reused holder is taken over. Returns `onBusy()` when a live holder keeps it past `wait`.
 */
export async function withPrFileLock<T>(
  key: Key,
  file: string,
  wait: LockWait,
  fn: () => Promise<T>,
  onBusy: () => T,
): Promise<T> {
  const path = resolvePrStatePath(key, file);
  const startedAt = ownStart();
  const mine: Holder = { pid: process.pid, ...(startedAt && { startedAt }), token: randomUUID() };
  for (let attempt = 0; ; attempt += 1) {
    if (await attemptLock(path, mine)) break;
    if (attempt + 1 >= wait.attempts) return onBusy();
    await delay(wait.retryMs);
  }
  try {
    return await fn();
  } finally {
    const current = await readRaw(path).catch(() => null);
    if (current !== null && parseHolder(current)?.token === mine.token)
      await unlink(path).catch(() => {});
  }
}
