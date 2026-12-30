/* eslint-disable max-lines */
import { blockQuietPoll } from "../../test-helpers/events/quiet-poll.test-support.mts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IterateResult } from "../types.mts";
import type { EventTransport, TransportResult } from "../events/types.mts";
vi.mock("./iterate/index.mts", () => ({ runIterate: vi.fn() }));
vi.mock("../config/load.mts", () => ({
  loadConfig: () => ({
    quotaWarningBands: [],
    iterate: { "stall-timeout-minutes": 30 },
    events: { source: "hook-harness", "fallback-interval-seconds": 300 },
  }),
}));
vi.mock("../events/hook-harness.mts", () => ({ createHookHarnessTransport: vi.fn() }));
vi.mock("../state/iterate-stall.mts", () => ({ readStallState: vi.fn() }));
vi.mock("../log/log-file.mts", () => ({ appendEntry: vi.fn() }));

import { createHookHarnessTransport } from "../events/hook-harness.mts";
import { readStallState } from "../state/iterate-stall.mts";
import { runIterate } from "./iterate/index.mts";
import { runPoll } from "./poll.mts";

const mockRunIterate = vi.mocked(runIterate);
const result = (action: string, extra: object = {}): IterateResult =>
  ({
    action,
    pr: 42,
    repo: "acme/widgets",
    baseBranch: "main",
    mergeStateStatus: "BLOCKED",
    state: "OPEN",
    log: "WAIT: waiting",
    inProgressChecks: [],
    ...extra,
  }) as unknown as IterateResult;

let transport: EventTransport;
let polls: TransportResult[];
let stderr: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readStallState).mockResolvedValue({ ok: true } as never);
  vi.useFakeTimers();
  polls = [{ events: [] }];
  transport = {
    poll: vi.fn(async (_scopes, waitMs) => {
      await blockQuietPoll(waitMs);
      return polls.length > 1 ? polls.shift()! : polls[0]!;
    }),
    finish: vi.fn(),
    close: vi.fn(),
  };
  vi.mocked(createHookHarnessTransport).mockResolvedValue(transport);
  stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});
afterEach(() => {
  vi.useRealTimers();
  stderr.mockRestore();
});

const stallAt = (offsetSeconds: number): void => {
  vi.mocked(readStallState).mockImplementation(
    async () =>
      ({ ok: true, state: { firstSeenAt: Date.now() / 1000 + offsetSeconds - 1800 } }) as never,
  );
};

const base = { prNumber: 42, format: "json", intervalSeconds: 60, timeoutSeconds: 300 } as const;

describe("runPoll with hook-harness events", () => {
  it("tells the source when the final uncached refresh finds the PR merged", async () => {
    mockRunIterate.mockResolvedValueOnce(result("wait", { fingerprintReused: true }));
    mockRunIterate.mockResolvedValue(result("cancel", { state: "MERGED" }));
    const done = runPoll({ ...base, timeoutSeconds: 0 });
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    expect(transport.finish).toHaveBeenCalledOnce();
    expect(transport.finish).toHaveBeenCalledWith([{ repo: "acme/widgets", pr: 42 }]);
  });

  it("tells the source when a tick finds the PR merged or closed, and not while it is open", async () => {
    mockRunIterate.mockResolvedValueOnce(result("wait"));
    mockRunIterate.mockResolvedValue(result("cancel", { state: "MERGED" }));
    const done = runPoll({ ...base, timeoutSeconds: 1000 });
    await vi.advanceTimersByTimeAsync(300_000);
    await done;
    expect(transport.finish).toHaveBeenCalledOnce();
    expect(transport.finish).toHaveBeenCalledWith([{ repo: "acme/widgets", pr: 42 }]);
  });

  it("wakes on an event matched by the head SHA the tick read, then ticks again", async () => {
    mockRunIterate.mockImplementationOnce(async (opts) => {
      opts.eventTargetSink!.headSha = "abc123";
      opts.eventTargetSink!.headRef = "feature";
      return result("wait");
    });
    mockRunIterate.mockResolvedValue(result("cancel", { state: "MERGED" }));
    polls = [
      {
        events: [
          {
            id: "x",
            event: "check_suite",
            repo: "acme/widgets",
            prs: [],
            headSha: "abc123",
            headRef: null,
            baseRef: null,
          },
        ],
      },
    ];
    const done = runPoll({ ...base, verbose: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await done).action).toBe("cancel");
    expect(mockRunIterate).toHaveBeenCalledTimes(2);
    expect(mockRunIterate.mock.calls[0]![0].eventTargetSink).toBeDefined();
    expect(vi.mocked(createHookHarnessTransport).mock.calls[0]![0]).toBeTypeOf("number");
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining("— waiting for an event\n"));
    expect(stderr).toHaveBeenCalledWith(
      expect.stringContaining("woke on check_suite acme/widgets"),
    );
    expect(transport.close).toHaveBeenCalledOnce();
  });

  it("says it is waiting for an event in --quiet-status mode too", async () => {
    mockRunIterate.mockResolvedValue(result("wait"));
    const done = runPoll({ ...base, timeoutSeconds: 100, quietStatus: true });
    await vi.advanceTimersByTimeAsync(100_000);
    await done;
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining("— waiting for an event\n"));
  });

  it("waits out a short window for events instead of giving up early, then returns the last wait", async () => {
    mockRunIterate.mockResolvedValue(result("wait"));
    const done = runPoll({ ...base, timeoutSeconds: 100 });
    await vi.advanceTimersByTimeAsync(100_000);
    expect((await done).action).toBe("wait");
    expect(mockRunIterate).toHaveBeenCalledTimes(1);
    expect(transport.close).toHaveBeenCalledOnce();
  });

  it("uses events for a swallowed mark_ready under --merge", async () => {
    mockRunIterate
      .mockResolvedValueOnce(result("mark_ready"))
      .mockResolvedValue(result("cancel", { state: "MERGED" }));
    polls = [
      {
        events: [
          {
            id: "y",
            event: "pull_request",
            repo: "acme/widgets",
            prs: [42],
            headSha: null,
            headRef: null,
            baseRef: null,
          },
        ],
      },
    ];
    const done = runPoll({ ...base, merge: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await done).action).toBe("cancel");
    expect(mockRunIterate).toHaveBeenCalledTimes(2);
  });

  it("falls back to the plain interval when the source is unhealthy", async () => {
    mockRunIterate
      .mockResolvedValueOnce(result("wait"))
      .mockResolvedValue(result("cancel", { state: "MERGED" }));
    polls = [{ events: [], unhealthy: "relay answered HTTP 503" }];
    const done = runPoll(base);
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await done).action).toBe("cancel");
  });

  describe("time-based deadline cap", () => {
    beforeEach(() => {
      mockRunIterate
        .mockResolvedValueOnce(result("wait"))
        .mockResolvedValue(result("cancel", { state: "MERGED" }));
    });

    it("wakes at the stall deadline instead of the 300s fallback", async () => {
      stallAt(100);
      const done = runPoll({ ...base, timeoutSeconds: 1000, verbose: true });
      await vi.advanceTimersByTimeAsync(100_000);
      expect((await done).action).toBe("cancel");
      expect(mockRunIterate).toHaveBeenCalledTimes(2);
      expect(stderr).toHaveBeenCalledWith(expect.stringContaining("on stall-timeout deadline"));
    });

    it("wakes at the CI-start deadline reported by the tick", async () => {
      vi.mocked(readStallState).mockResolvedValue({ ok: true } as never);
      mockRunIterate.mockReset();
      mockRunIterate.mockImplementationOnce(async (opts) => {
        opts.stallDeadlineSink!.ciStartDeadlineSeconds = Date.now() / 1000 + 90;
        return result("wait");
      });
      mockRunIterate.mockResolvedValue(result("cancel", { state: "MERGED" }));
      const done = runPoll({ ...base, timeoutSeconds: 1000, verbose: true });
      await vi.advanceTimersByTimeAsync(90_000);
      await done;
      expect(stderr).toHaveBeenCalledWith(expect.stringContaining("woke on CI-start deadline"));
    });

    it("wakes when the settle window reported by the tick ends", async () => {
      vi.mocked(readStallState).mockResolvedValue({ ok: true } as never);
      mockRunIterate.mockReset();
      mockRunIterate.mockImplementationOnce(async (opts) => {
        opts.stallDeadlineSink!.settleDeadlineSeconds = Date.now() / 1000 + 97;
        return result("wait");
      });
      mockRunIterate.mockResolvedValue(result("cancel", { state: "MERGED" }));
      const done = runPoll({ ...base, timeoutSeconds: 1000, verbose: true });
      await vi.advanceTimersByTimeAsync(97_000);
      await done;
      expect(stderr).toHaveBeenCalledWith(
        expect.stringContaining("woke on settle-window deadline"),
      );
    });

    it("never ticks sooner than the plain interval when the deadline is past", async () => {
      stallAt(-10);
      const done = runPoll({ ...base, timeoutSeconds: 1000 });
      await vi.advanceTimersByTimeAsync(59_000);
      expect(mockRunIterate).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect((await done).action).toBe("cancel");
    });
  });
});
