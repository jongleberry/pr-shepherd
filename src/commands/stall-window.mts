import type { StallState } from "../state/stall-state-store.mts";
import { SAFETY_NET_SECONDS } from "./next-check.mts";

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
    nowSeconds - stored.lastSeenAt <= longestPollingGap(stallTimeoutSeconds);
  return {
    fingerprint,
    firstSeenAt: continues ? stored.firstSeenAt : nowSeconds,
    lastSeenAt: nowSeconds,
  };
}

/**
 * One loop's wait can last until the stall deadline itself, so the limit must exceed the timeout
 * or a stall could never escalate. The margin covers a late wake-up and the work between runs.
 */
function longestPollingGap(stallTimeoutSeconds: number): number {
  return stallTimeoutSeconds + Math.max(stallTimeoutSeconds, SAFETY_NET_SECONDS);
}
