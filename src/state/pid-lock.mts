import { linkSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readProcessStart } from "./process-start.mts";

/** What every pid lock file holds: who has it, and the flags it was started with. */
export interface LockHolder {
  pid: number;
  /** Opaque process start token; absent when the holder's start time could not be read. */
  startedAt?: string;
  flags: string[];
}

export type LockAcquire<H extends LockHolder> = { acquired: true } | { acquired: false; holder: H };

const GUARD_STALE_MS = 10_000;
const ATTEMPTS = 4;
let tmpSeq = 0;

/** `strict` (inspection only) also requires a `pr`, string flags and startedAt; acquisition stays lax. */
export function parseHolder(
  raw: string,
  strict = false,
): (LockHolder & { pr?: number }) | undefined {
  try {
    const parsed = JSON.parse(raw) as Partial<LockHolder> & { pr?: number };
    const valid =
      Number.isInteger(parsed.pid) &&
      parsed.pid! > 0 &&
      Array.isArray(parsed.flags) &&
      (!strict ||
        (Number.isInteger(parsed.pr) &&
          parsed.flags.every((flag) => typeof flag === "string") &&
          (parsed.startedAt === undefined || typeof parsed.startedAt === "string")));
    return valid ? (parsed as LockHolder) : undefined;
  } catch {
    return undefined;
  }
}

export function readHolder<H extends LockHolder>(path: string): H | undefined {
  try {
    return parseHolder(readFileSync(path, "utf8")) as H | undefined;
  } catch {
    return undefined;
  }
}

/** Only ESRCH proves the process is gone; EPERM (a sandbox hiding it) means it exists. */
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/** Dead holder, or a live PID whose readable start time differs (PID reuse). Unreadable start: alive. */
export function isStale(holder: LockHolder): boolean {
  if (!pidAlive(holder.pid)) return true;
  if (!holder.startedAt) return false;
  const current = readProcessStart(holder.pid);
  return current !== undefined && current !== holder.startedAt;
}

/** Publishes the full lock content atomically: the hard link fails with EEXIST when a lock exists. */
function linkLock(path: string, holder: LockHolder): boolean {
  const tmp = `${path}.${process.pid}.${(tmpSeq += 1)}.tmp`;
  writeFileSync(tmp, JSON.stringify(holder));
  try {
    linkSync(tmp, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** Only the holder of the guard may remove a stale lock, so two takeovers cannot both win. */
function takeOver(path: string, guard: string, mine: LockHolder): boolean {
  try {
    writeFileSync(guard, "", { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    // A guard left by a crashed takeover must not block the lock forever.
    const guardMtime = statSync(guard, { throwIfNoEntry: false })?.mtimeMs ?? Date.now();
    if (Date.now() - guardMtime > GUARD_STALE_MS) {
      rmSync(guard, { force: true });
    }
    return false;
  }
  try {
    const current = readHolder(path);
    if (current && !isStale(current)) return false;
    rmSync(path, { force: true });
    return linkLock(path, mine);
  } finally {
    rmSync(guard, { force: true });
  }
}

/** This process's holder record: its pid, start token and flags, plus any extra fields. */
export function holderFor<E extends object>(flags: string[], extra: E): LockHolder & E {
  const startedAt = readProcessStart(process.pid);
  return { ...extra, pid: process.pid, ...(startedAt && { startedAt }), flags };
}

/**
 * Claims the lock file at `path` (its takeover guard is `guard`), taking it over from a dead or
 * PID-reused holder. The caller creates the directory.
 */
export function acquireLockAt<H extends LockHolder>(
  path: string,
  guard: string,
  mine: H,
  describe: string,
): LockAcquire<H> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    if (linkLock(path, mine)) return { acquired: true };
    const current = readHolder<H>(path);
    if ((current === undefined || isStale(current)) && takeOver(path, guard, mine)) {
      return { acquired: true };
    }
    const holder = readHolder<H>(path);
    if (holder && !isStale(holder)) return { acquired: false, holder };
  }
  throw new Error(`could not acquire the ${describe}`);
}

/** Removes the lock at `path` when this process holds it; another process's lock is never touched. */
export function releaseLockAt(path: string): void {
  if (readHolder(path)?.pid === process.pid) rmSync(path, { force: true });
}

const hooked = new WeakSet<() => void>();

/** Runs `release` when the process exits, and before it dies of SIGINT, SIGTERM or SIGHUP. */
export function releaseOnExit(release: () => void): void {
  if (hooked.has(release)) return;
  hooked.add(release);
  process.on("exit", release);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => {
      release();
      process.kill(process.pid, signal);
    });
  }
}
