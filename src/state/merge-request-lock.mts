import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { dirname } from "node:path";
import { link, mkdir, unlink, writeFile } from "./guarded-fs.mts";
import { resolvePrStatePath } from "./base.mts";
import { readProcessStart } from "./process-start.mts";

type Key = { owner: string; repo: string; pr: number };
interface Holder {
  pid: number;
  /** Opaque process start token; absent when it could not be read. */
  startedAt?: string;
  token: string;
}

const GUARD_STALE_MS = 10_000;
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
 * Only the guard's creator removes a dead or unparseable holder's lock, and only while the file
 * still holds the exact bytes it judged, so two takeovers cannot both win and a lock linked in the
 * meantime survives. A missing file is not taken over: the caller's next link attempt claims it.
 */
async function takeOverIfStale(path: string, mine: Holder): Promise<boolean> {
  const seen = await readRaw(path);
  if (seen === null) return false;
  const holder = parseHolder(seen);
  if (holder && !isStale(holder)) return false;
  const guard = `${path}.guard`;
  try {
    await writeFile(guard, "", { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    // A guard left by a crashed takeover must not block the PR forever.
    const mtime = await stat(guard).then(
      (s) => s.mtimeMs,
      () => Date.now(),
    );
    if (Date.now() - mtime > GUARD_STALE_MS) await unlink(guard).catch(() => {});
    return false;
  }
  try {
    if ((await readRaw(path)) !== seen) return false;
    await unlink(path).catch(() => {});
    return await linkLock(path, mine);
  } finally {
    await unlink(guard).catch(() => {});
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
  await mkdir(dirname(path), { recursive: true });
  const startedAt = ownStart();
  const mine: Holder = { pid: process.pid, ...(startedAt && { startedAt }), token: randomUUID() };
  for (let attempt = 0; ; attempt += 1) {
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
