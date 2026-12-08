import { blockQuietPoll } from "../../test-helpers/events/quiet-poll.test-support.mts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IterateResult } from "../types.mts";
vi.mock("./iterate/index.mts", () => ({ runIterate: vi.fn() }));
vi.mock("../config/load.mts", () => ({
  loadConfig: () => ({
    quotaWarningBands: [],
    iterate: { "stall-timeout-minutes": 30 },
    events: { source: "hook-harness", "fallback-interval-seconds": 300 },
  }),
}));
vi.mock("../events/hook-harness.mts", () => ({ createHookHarnessTransport: vi.fn() }));
vi.mock("../log/log-file.mts", () => ({ appendEntry: vi.fn() }));

import { createHookHarnessTransport } from "../events/hook-harness.mts";
import { runIterate } from "./iterate/index.mts";
import { runPoll } from "./poll.mts";

const result = (action: string, extra: object = {}): IterateResult =>
  ({
    action,
    pr: 42,
    repo: "acme/widgets",
    baseBranch: "main",
    mergeStateStatus: "CLEAN",
    state: "OPEN",
    inProgressChecks: [],
    ...extra,
  }) as unknown as IterateResult;

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(createHookHarnessTransport).mockResolvedValue({
    poll: vi.fn(async (_scopes, waitMs) => {
      await blockQuietPoll(waitMs);
      return { events: [] };
    }),
    close: vi.fn(),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("--until-terminal wakes at the ready-delay deadline instead of the event fallback", async () => {
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  vi.mocked(runIterate)
    .mockResolvedValueOnce(result("ready", { remainingSeconds: 90, log: "READY: counting" }))
    .mockResolvedValue(result("cancel", { reason: "ready-delay-elapsed", log: "CANCEL: done" }));
  const done = runPoll({
    prNumber: 42,
    format: "json",
    intervalSeconds: 120,
    timeoutSeconds: 300,
    untilTerminal: true,
    verbose: true,
  });
  await vi.advanceTimersByTimeAsync(90_000);
  expect((await done).action).toBe("cancel");
  expect(runIterate).toHaveBeenCalledTimes(2);
  expect(stderr).toHaveBeenCalledWith(expect.stringContaining("woke on ready-delay deadline"));
});
