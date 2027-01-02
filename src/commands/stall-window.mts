import { AsyncLocalStorage } from "node:async_hooks";
import type { StallState } from "../state/stall-state-store.mts";
import { SAFETY_NET_SECONDS } from "./next-check.mts";

const pollingLoop = new AsyncLocalStorage<{ startedAtSeconds: number }>();

/** Runs a poll loop. Its own waits, however long, are not gaps between its runs. */
export function withPollingLoop<T>(run: () => Promise<T>): Promise<T> {
  return pollingLoop.run({ startedAtSeconds: Math.floor(Date.now() / 1000) }, run);
}

/**
 * The stall window a run belongs to. It continues while the fingerprint is unchanged and runs
 * keep coming. A changed fingerprint, a clock that went backwards, or a gap in which nobody
 * polled starts a new one: unpolled time is not evidence that the PR is stuck.
 */
export function nextStallWindow(
  stored: StallState | null,
  fingerprint: string,
  nowSeconds: number,
  stallTimeoutSeconds: number,
): StallState {
  const continues =
    stored !== null &&
    stored.fingerprint === fingerprint &&
    stored.firstSeenAt <= nowSeconds &&
    (seenByThisLoop(stored) ||
      nowSeconds - stored.lastSeenAt <= longestPollingGap(stallTimeoutSeconds));
  return {
    fingerprint,
    firstSeenAt: continues ? stored.firstSeenAt : nowSeconds,
    lastSeenAt: nowSeconds,
  };
}

function seenByThisLoop(stored: StallState): boolean {
  const loop = pollingLoop.getStore();
  return loop !== undefined && stored.lastSeenAt >= loop.startedAtSeconds;
}

/**
 * The limit between separate runs. A caller told to check again at the stall deadline waits for
 * the whole timeout, so the limit must exceed it or a stall could never escalate. The margin
 * covers a late wake-up and the work between runs.
 */
function longestPollingGap(stallTimeoutSeconds: number): number {
  return stallTimeoutSeconds + Math.max(stallTimeoutSeconds, SAFETY_NET_SECONDS);
}
