import { expect, it, vi } from "vitest";
import {
  mockRunIterate,
  makeCancelResult,
  makeWaitResult,
  registerPollHooks,
} from "../../test-helpers/commands/poll.test-support.mts";
import type { StallState } from "../state/stall-state-store.mts";
import { runPoll } from "./poll.mts";
import { nextStallWindow } from "./stall-window.mts";

registerPollHooks();

it("keeps one stall window across the loop's own long interval, but not across an earlier gap", async () => {
  const interval = 3 * 3600;
  const start = Math.floor(Date.now() / 1000);
  // Left by a run that ended six hours before this loop started.
  let stored: StallState = {
    fingerprint: "same",
    firstSeenAt: start - 7 * 3600,
    lastSeenAt: start - 6 * 3600,
  };
  const windows: StallState[] = [];
  mockRunIterate.mockImplementation(async () => {
    stored = nextStallWindow(stored, "same", Math.floor(Date.now() / 1000), 3600);
    windows.push(stored);
    return windows.length === 2 ? makeCancelResult() : makeWaitResult();
  });
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

  const done = runPoll({
    prNumber: 42,
    format: "text",
    intervalSeconds: interval,
    timeoutSeconds: 0,
    untilTerminal: true,
  });
  await vi.advanceTimersByTimeAsync(interval * 1000);
  await done;
  stderr.mockRestore();

  expect(windows).toEqual([
    { fingerprint: "same", firstSeenAt: start, lastSeenAt: start },
    { fingerprint: "same", firstSeenAt: start, lastSeenAt: start + interval },
  ]);
});
