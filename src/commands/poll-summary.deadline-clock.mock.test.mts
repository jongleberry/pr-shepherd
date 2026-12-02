import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventTransport } from "../events/types.mts";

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
vi.mock("../events/config.mts", () => ({
  resolveEventsSource: vi.fn(() => ({ kind: "relay", url: "https://r", token: "t" })),
}));
vi.mock("../events/relay.mts", () => ({
  createRelayTransport: vi.fn(),
  RELAY_REQUEST_TIMEOUT_MS: 10_000,
}));
vi.mock("../log/log-file.mts", () => ({ appendEntry: vi.fn() }));
// The deadline read is the awaited step before the event wait; make it take 5s of clock time.
vi.mock("./stall-deadline.mts", () => ({
  aggregateDeadline: vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    return undefined;
  }),
}));
vi.mock("./poll-events.mts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./poll-events.mts")>();
  return { ...actual, pauseBeforeNextTick: vi.fn(async () => true) };
});

import { row } from "../../test-helpers/commands/poll-summary-stack.test-support.mts";
import { createRelayTransport } from "../events/relay.mts";
import { fetchPollSummary } from "../github/poll-summary.mts";
import { pauseBeforeNextTick } from "./poll-events.mts";
import { runAggregatePoll } from "./poll-summary.mts";

describe("runAggregatePoll event-wait window", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    const transport: EventTransport = {
      intervalMs: 15_000,
      poll: vi.fn(async () => ({ events: [] })),
      close: vi.fn(),
    };
    vi.mocked(createRelayTransport).mockReturnValue(transport);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("measures remainingMs after the deadline read, not from the pre-read clock", async () => {
    vi.mocked(fetchPollSummary).mockResolvedValue({
      selection: { kind: "prs" as const, requested: [1, 2] },
      prs: [1, 2].map((pr) => row(pr, pr, { action: "wait", state: "OPEN" })),
    } as never);
    const done = runAggregatePoll({
      prNumbers: [1, 2],
      targetRepository: { owner: "acme", name: "widgets" },
      intervalSeconds: 120,
      timeoutSeconds: 600,
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await done).reason).toBe("timeout");
    // 600s window minus the 5s the deadline read took; the pre-read value would be 600_000.
    expect(vi.mocked(pauseBeforeNextTick).mock.calls[0]![0].remainingMs).toBe(595_000);
  });
});
