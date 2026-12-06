import { afterEach, describe, it, expect, vi } from "vitest";
import {
  mockRunIterate,
  makeWaitResult,
  makeCancelResult,
  registerPollHooks,
} from "../../test-helpers/commands/poll.test-support.mts";
import type { IterateResult } from "../types.mts";
import { runPoll } from "./poll.mts";
registerPollHooks();
afterEach(() => {
  vi.restoreAllMocks();
});

const makeReadyResult = (remainingSeconds: number): IterateResult =>
  makeWaitResult({
    action: "ready",
    status: "READY",
    mergeStateStatus: "CLEAN",
    remainingSeconds,
    log: `READY: PR #42 is ready — ${remainingSeconds}s of ready-delay remaining — 3 passing`,
  } as unknown as Partial<IterateResult>);
const elapsed = { ...makeCancelResult(), reason: "ready-delay-elapsed" } as IterateResult;

describe("runPoll — ready-delay countdown", () => {
  it("--until-terminal polls through READY until the delay elapses", async () => {
    mockRunIterate
      .mockResolvedValueOnce(makeReadyResult(45))
      .mockResolvedValueOnce(makeReadyResult(15))
      .mockResolvedValue(elapsed);
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

    const pollPromise = runPoll({
      prNumber: 42,
      format: "text",
      intervalSeconds: 30,
      timeoutSeconds: 1,
      untilTerminal: true,
    });

    await vi.advanceTimersByTimeAsync(30_000);
    expect(mockRunIterate).toHaveBeenCalledTimes(2);
    // The second pause sleeps only the 15s left on the countdown, not the 30s interval.
    await vi.advanceTimersByTimeAsync(15_000);
    const result = await pollPromise;

    expect(mockRunIterate).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ action: "cancel", reason: "ready-delay-elapsed" });
    expect(stderr).toHaveBeenCalledWith(
      "[poll tick 1 / +0s] READY — PR #42 is ready — 45s of ready-delay remaining — 3 passing\n",
    );
  });

  it("--until-terminal returns READY when the countdown does not move", async () => {
    // An unwritable ready-delay marker restarts the full delay on every tick.
    mockRunIterate.mockResolvedValue(makeReadyResult(120));
    vi.spyOn(process.stderr, "write").mockReturnValue(true);

    const pollPromise = runPoll({
      prNumber: 42,
      format: "text",
      intervalSeconds: 30,
      timeoutSeconds: 1,
      untilTerminal: true,
    });
    await vi.advanceTimersByTimeAsync(30_000);
    const result = await pollPromise;

    expect(mockRunIterate).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ action: "ready", remainingSeconds: 120 });
  });

  it("--until-terminal keeps polling when a new head restarts the countdown", async () => {
    mockRunIterate
      .mockResolvedValueOnce({ ...makeReadyResult(30), headSha: "aaa" } as IterateResult)
      .mockResolvedValueOnce({ ...makeReadyResult(120), headSha: "bbb" } as IterateResult)
      .mockResolvedValue(elapsed);
    vi.spyOn(process.stderr, "write").mockReturnValue(true);

    const pollPromise = runPoll({
      prNumber: 42,
      format: "text",
      intervalSeconds: 30,
      timeoutSeconds: 1,
      untilTerminal: true,
    });
    await vi.advanceTimersByTimeAsync(60_000);
    const result = await pollPromise;

    expect(mockRunIterate).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ action: "cancel", reason: "ready-delay-elapsed" });
  });

  it("--until-terminal keeps polling when a new event restarts the countdown on the same head", async () => {
    mockRunIterate
      .mockResolvedValueOnce(makeReadyResult(30))
      .mockResolvedValueOnce(makeReadyResult(110))
      .mockResolvedValue(elapsed);
    vi.spyOn(process.stderr, "write").mockReturnValue(true);

    const pollPromise = runPoll({
      prNumber: 42,
      format: "text",
      intervalSeconds: 30,
      timeoutSeconds: 1,
      untilTerminal: true,
    });
    await vi.advanceTimersByTimeAsync(60_000);
    const result = await pollPromise;

    expect(mockRunIterate).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ action: "cancel", reason: "ready-delay-elapsed" });
  });

  it("the bounded poll still returns READY on the first tick", async () => {
    mockRunIterate.mockResolvedValue(makeReadyResult(45));

    const result = await runPoll({
      prNumber: 42,
      format: "text",
      intervalSeconds: 30,
      timeoutSeconds: 300,
    });

    expect(mockRunIterate).toHaveBeenCalledTimes(1);
    expect(result.action).toBe("ready");
  });
});
