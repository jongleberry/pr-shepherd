import { vi } from "vitest";

/** How long a fake blocking transport waits in a quiet poll before it returns. */
const QUIET_POLL_MS = 15_000;

/**
 * Stand-in for a real transport's blocking `poll`: advance the fake clock by the time a quiet poll
 * would block, so a loop that polls again until its deadline ends. Needs `vi.useFakeTimers()`.
 */
export function elapseQuietPoll(waitMs: number): void {
  vi.setSystemTime(Date.now() + Math.min(QUIET_POLL_MS, waitMs));
}

/** The same stand-in for tests that run timers on `vi.advanceTimersByTimeAsync`. */
export function blockQuietPoll(waitMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.min(QUIET_POLL_MS, waitMs)));
}
