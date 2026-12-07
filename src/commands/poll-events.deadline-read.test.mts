import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../util/sleep.mts", () => ({ sleep: vi.fn(async () => {}) }));

import { sleep } from "../util/sleep.mts";
import { pauseBeforeNextTick, type PollEvents } from "./poll-events.mts";

const target = { repo: "acme/widgets", pr: 7 };
const base = {
  label: "poll tick 1 / +0s",
  targets: [target],
  sleepMs: 120_000,
  intervalMs: 120_000,
  tickStartedAt: 0,
  remainingMs: 600_000,
  recheck: false,
  announce: vi.fn(),
};

function events(engaged: boolean): PollEvents {
  return {
    engaged: () => engaged,
    waitTick: vi.fn(async () => false),
    finish: vi.fn(),
    kept: () => [],
    close: vi.fn(async () => {}),
  };
}

describe("pauseBeforeNextTick deadline read", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads the deadline only for an event wait, and takes its time out of the window", async () => {
    const source = events(true);
    // The read takes 5s of clock time.
    const readDeadline = vi.fn(async () => {
      vi.setSystemTime(Date.now() + 5_000);
      return { deadlineAt: Date.now() + 60_000, deadlineReason: "stall-timeout" };
    });
    await pauseBeforeNextTick({ ...base, events: source, readDeadline });
    expect(readDeadline).toHaveBeenCalledOnce();
    expect(source.waitTick).toHaveBeenCalledWith(
      expect.objectContaining({
        // 600s window minus the 5s the deadline read took.
        remainingMs: 595_000,
        deadlineAt: Date.now() + 60_000,
        deadlineReason: "stall-timeout",
      }),
    );
  });

  it("skips the read for a plain sleep", async () => {
    const readDeadline = vi.fn(async () => undefined);
    await pauseBeforeNextTick({ ...base, events: events(false), readDeadline });
    expect(readDeadline).not.toHaveBeenCalled();
    expect(sleep).toHaveBeenCalledWith(120_000);
  });
});
