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

const ATTEMPTS = 40;
const RETRY_MS = 25;

let ownStartToken: { value: string | undefined } | undefined;
/** This process's start token, read once: reading it may spawn `ps`. */
function ownStart(): string | undefined {
  ownStartToken ??= { value: readProcessStart(process.pid) };
  return ownStartToken.value;
}

const lockPath = (key: Key) => resolvePrStatePath(key, "merge-request.lock");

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
 * claim behind, so that lock stays busy (fail closed) until `pr-shepherd admin clean pr <N>`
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

/**
 * Runs `fn` while this process exclusively owns the PR's merge-request state, so claiming,
 * superseding, and retiring a request are each one step to every other `apply merge`. The lock
 * covers local file work only, never a GitHub call, so the bounded wait is short. A dead or
 * PID-reused holder is taken over. Returns `onBusy()` when a live holder keeps it.
 */
export async function withMergeRequestLock<T>(
  key: Key,
  fn: () => Promise<T>,
  onBusy: () => T,
): Promise<T> {
  const path = lockPath(key);
  const startedAt = ownStart();
  const mine: Holder = { pid: process.pid, ...(startedAt && { startedAt }), token: randomUUID() };
  for (let attempt = 0; ; attempt += 1) {
    // Every attempt: `admin clean` may remove the PR directory while this process waits.
    await mkdir(dirname(path), { recursive: true });
    if ((await linkLock(path, mine)) || (await takeOverIfStale(path, mine))) break;
    if (attempt + 1 >= ATTEMPTS) return onBusy();
    await delay(RETRY_MS);
  }
  try {
    return await fn();
  } finally {
    const current = await readRaw(path).catch(() => null);
    if (current !== null && parseHolder(current)?.token === mine.token)
      await unlink(path).catch(() => {});
  }
}

/** True only when a parseable holder's process is provably alive; a dead or unreadable one is not. */
async function holderAlive(key: Key): Promise<boolean> {
  const raw = await readRaw(lockPath(key));
  const holder = raw === null ? undefined : parseHolder(raw);
  return holder !== undefined && !isStale(holder);
}

/**
 * Runs `fn` while holding the merge-request lock of every listed PR, acquired in order, so no
 * request is mid-way between its generation check and its write. A lock that stays busy blocks
 * only while its holder is alive: a dead holder whose takeover claim crashed keeps the lock busy
 * forever, and removing the PR's state is its documented recovery. Returns the first PR whose lock
 * a live process holds instead of running `fn`.
 */
export async function withMergeRequestLocks<T>(
  keys: readonly Key[],
  fn: () => Promise<T>,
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
  if (await holderAlive(key)) return { ok: false, busy: key };
  return withMergeRequestLocks(rest, fn);
}
