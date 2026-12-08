import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { resolveStateBase } from "./base.mts";
import {
  acquireLockAt,
  holderFor,
  releaseLockAt,
  releaseOnExit,
  type LockAcquire,
  type LockHolder,
} from "./pid-lock.mts";

const LOCK_FILE = "subscriptions-prune.lock.json";
const GUARD_FILE = "subscriptions-prune.lock.guard";

let held: string | undefined;

/**
 * Claims the one `subscriptions prune` lock for this state directory: a file in the root of the
 * state directory, not per repository or scope, taken over from a dead or PID-reused holder. It is
 * released when the process exits or is signalled. Runs with different `$PR_SHEPHERD_STATE_DIR`
 * values hold different locks; overlapping prunes are safe because deleting a subscription that
 * is already gone is idempotent.
 */
export function acquirePruneLock(): LockAcquire<LockHolder> {
  const base = resolveStateBase();
  mkdirSync(base, { recursive: true });
  const path = join(base, LOCK_FILE);
  const result = acquireLockAt(
    path,
    join(base, GUARD_FILE),
    holderFor([], {}),
    "subscriptions prune lock",
  );
  if (result.acquired) {
    held = path;
    releaseOnExit(releasePruneLock);
  }
  return result;
}

/** Removes this process's prune lock; another process's lock is never touched. */
export function releasePruneLock(): void {
  if (held) releaseLockAt(held);
  held = undefined;
}
