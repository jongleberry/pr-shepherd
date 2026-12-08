/* eslint-disable max-lines */
import { blockQuietPoll } from "../../test-helpers/events/quiet-poll.test-support.mts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventTransport, TransportResult } from "../events/types.mts";

vi.mock("../github/poll-summary.mts", () => ({ fetchPollSummary: vi.fn() }));
vi.mock("../github/api-telemetry.mts", () => ({
  withApiTelemetryScope: vi.fn((callback: () => unknown) => callback()),
  summarizeApiTelemetry: vi.fn(() => undefined),
  withGraphqlCredentialFingerprint: <T,>(sample: T) => sample,
  withRestCoreCredentialFingerprint: <T,>(sample: T) => sample,
}));
vi.mock("../config/load.mts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/load.mts")>();
  return {
    ...actual,
    loadConfig: () => ({
      ...actual.loadConfig(),
      events: { source: "hook-harness", "fallback-interval-seconds": 300 },
    }),
  };
});
vi.mock("../events/hook-harness.mts", () => ({ createHookHarnessTransport: vi.fn() }));
vi.mock("../log/log-file.mts", () => ({ appendEntry: vi.fn() }));
// Real state files would make the stack test depend on disk speed under fake timers.
vi.mock("../state/stack-stall.mts", () => ({
  readStackStallState: vi.fn(async () => ({ ok: true, state: null })),
  writeStackStallState: vi.fn(async () => ({ ok: true })),
  clearStackStallState: vi.fn(async () => undefined),
}));
vi.mock("../state/stack-merge-approval.mts", () => ({
  readApprovedLayers: vi.fn(async () => null),
  writeApprovedLayers: vi.fn(async () => undefined),
  clearApprovedLayers: vi.fn(async () => undefined),
}));

import { row } from "../../test-helpers/commands/poll-summary-stack.test-support.mts";
import { createHookHarnessTransport } from "../events/hook-harness.mts";
import { fetchPollSummary } from "../github/poll-summary.mts";
import { EXIT, ShepherdError } from "../exit-codes.mts";
import { runAggregatePoll } from "./poll-summary.mts";

const mockFetch = vi.mocked(fetchPollSummary);
const opts = { prNumbers: [1, 2], targetRepository: { owner: "acme", name: "widgets" } };
let transport: EventTransport;
let polls: TransportResult[];

const summary = (action: "wait" | "cancel") => ({
  selection: { kind: "prs" as const, requested: [1, 2] },
  prs: [1, 2].map((pr) =>
    row(pr, pr, {
      action,
      state: action === "cancel" ? "MERGED" : "OPEN",
      mergeStateStatus: "UNKNOWN",
    }),
  ),
});

beforeEach(() => {
  vi.clearAllMocks();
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
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("runAggregatePoll with hook-harness events", () => {
  it("tells the source about layers merged after their stack disappeared", async () => {
    mockFetch
      .mockResolvedValueOnce({
        selection: { kind: "stack", anchor: 2, stackNumber: 1, stackSize: 2 },
        prs: [1, 2].map((pr) =>
          row(pr, pr, {
            action: "wait",
            state: "OPEN",
            readyReceipt: true,
            isInMergeQueue: true,
            stack: { number: 1, size: 2, position: pr, baseRefName: "main" },
          }),
        ),
      } as never)
      .mockRejectedValueOnce(
        new ShepherdError("PR #2 is not part of a native GitHub stack", EXIT.UNAVAILABLE),
      )
      .mockResolvedValueOnce(summary("cancel") as never);
    const done = runAggregatePoll({
      prNumbers: [],
      stackPrNumber: 2,
      untilTerminal: true,
      targetRepository: opts.targetRepository,
      intervalSeconds: 120,
      timeoutSeconds: 600,
    });
    let finished = false;
    void done.then(
      () => (finished = true),
      () => (finished = true),
    );
    for (let turn = 0; turn < 200 && !finished; turn += 1) {
      await vi.advanceTimersByTimeAsync(60_000);
    }
    await done;
    expect(transport.finish).toHaveBeenLastCalledWith([
      { repo: "acme/widgets", pr: 1 },
      { repo: "acme/widgets", pr: 2 },
    ]);
  });

  it("tells the source which PRs of each tick are merged or closed", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ...summary("wait"),
        prs: [row(1, 1, { action: "cancel", state: "MERGED" }), row(2, 2, { action: "wait" })],
      } as never)
      .mockResolvedValue(summary("cancel") as never);
    const done = runAggregatePoll({ ...opts, intervalSeconds: 120, timeoutSeconds: 600 });
    await vi.advanceTimersByTimeAsync(600_000);
    await done;
    expect(transport.finish).toHaveBeenNthCalledWith(1, [{ repo: "acme/widgets", pr: 1 }]);
    expect(transport.finish).toHaveBeenLastCalledWith([
      { repo: "acme/widgets", pr: 1 },
      { repo: "acme/widgets", pr: 2 },
    ]);
  });

  it("wakes on an event for any watched PR and ticks again", async () => {
    mockFetch
      .mockResolvedValueOnce(summary("wait") as never)
      .mockResolvedValue(summary("cancel") as never);
    polls = [
      {
        events: [
          {
            id: "e",
            event: "check_suite",
            repo: "acme/widgets",
            prs: [2],
            headSha: null,
            headRef: null,
            baseRef: null,
          },
        ],
      },
    ];
    const done = runAggregatePoll({
      ...opts,
      intervalSeconds: 120,
      timeoutSeconds: 600,
      verbose: true,
    });
    await vi.advanceTimersByTimeAsync(240_000);
    expect((await done).reason).toBe("all_terminal");
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(transport.close).toHaveBeenCalledOnce();
  });

  it("times out at the window end without an event, keeping the UNKNOWN recheck cadence", async () => {
    mockFetch.mockResolvedValue(summary("wait") as never);
    const done = runAggregatePoll({ ...opts, intervalSeconds: 120, timeoutSeconds: 200 });
    await vi.advanceTimersByTimeAsync(200_000);
    expect((await done).reason).toBe("timeout");
    // UNKNOWN mergeability caps the wait at the plain 120s, so a second tick runs.
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("does not use events during the debounce settle window", async () => {
    mockFetch.mockResolvedValue({
      selection: { kind: "prs" as const, requested: [1] },
      prs: [row(1, 1, { action: "triage", state: "OPEN" })],
    } as never);
    const done = runAggregatePoll({
      ...opts,
      intervalSeconds: 60,
      timeoutSeconds: 600,
      debounceSeconds: 60,
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await done).reason).toBe("actionable");
    expect(transport.poll).not.toHaveBeenCalled();
  });

  it("caps the event wait at a ready-delay deadline, but not below the plain interval", async () => {
    const waiting = (remainingSeconds: number) =>
      ({
        selection: { kind: "prs" as const, requested: [1, 2] },
        prs: [1, 2].map((pr) =>
          row(pr, pr, {
            action: "wait",
            state: "OPEN",
            mergeStateStatus: "BLOCKED",
            remainingSeconds,
          }),
        ),
      }) as never;
    mockFetch
      .mockResolvedValueOnce(waiting(100))
      .mockResolvedValueOnce(waiting(10))
      .mockResolvedValue(summary("cancel") as never);
    const done = runAggregatePoll({ ...opts, intervalSeconds: 60, timeoutSeconds: 1000 });
    await vi.advanceTimersByTimeAsync(100_000);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await done).reason).toBe("all_terminal");
  });
});
