import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventTransport } from "../events/types.mts";

vi.mock("../config/load.mts", () => ({
  loadConfig: () => ({ events: { source: "hook-harness", "fallback-interval-seconds": 300 } }),
}));
vi.mock("../events/config.mts", () => ({ resolveEventsSource: vi.fn() }));
vi.mock("../events/relay.mts", () => ({
  createRelayTransport: vi.fn(),
  RELAY_REQUEST_TIMEOUT_MS: 10_000,
}));
vi.mock("../events/serve.mts", () => ({ createServeTransport: vi.fn() }));
vi.mock("../github/github-fetch.mts", () => ({ githubFetch: vi.fn() }));
vi.mock("../log/log-file.mts", () => ({ appendEntry: vi.fn() }));
vi.mock("../util/sleep.mts", () => ({
  sleep: vi.fn(async (ms: number) => {
    vi.setSystemTime(Date.now() + ms);
  }),
}));

import { resolveEventsSource } from "../events/config.mts";
import { createRelayTransport } from "../events/relay.mts";
import { pauseBeforeNextTick, withPollEvents, type PollEvents } from "./poll-events.mts";

const target = { repo: "acme/widgets", pr: 7 };
const hit = {
  id: "h",
  event: "check_suite",
  action: "completed",
  repo: "acme/widgets",
  prs: [7],
  headSha: null,
  headRef: null,
  baseRef: null,
};

async function enabled(events: (typeof hit)[]): Promise<PollEvents> {
  vi.mocked(resolveEventsSource).mockReturnValue({ kind: "relay", url: "https://r", token: "t" });
  const transport: EventTransport = {
    intervalMs: 15_000,
    poll: vi.fn(async () => ({ events })),
    close: vi.fn(),
  };
  vi.mocked(createRelayTransport).mockReturnValue(transport);
  let result: PollEvents | undefined;
  await withPollEvents(false, async (value) => {
    result = value;
  });
  return result!;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_000_000);
});
afterEach(() => vi.useRealTimers());

// `--timeout 1s --interval 60s --debounce 0s`: the waiting playbook's one-tick fallback.
describe("event wait honours the poll deadline", () => {
  const pause = (events: PollEvents, remainingMs: number) =>
    pauseBeforeNextTick({
      events,
      announce: vi.fn(),
      targets: [target],
      sleepMs: 60_000,
      intervalMs: 60_000,
      tickStartedAt: Date.now(),
      remainingMs,
      recheck: false,
      label: "poll tick 1 / +0s",
    });

  it("stops when an event arrives inside the remaining window", async () => {
    const events = await enabled([hit]);
    const start = Date.now();
    expect(await pause(events, 700)).toBe(true);
    expect(Date.now() - start).toBe(700);
  });

  it("counts the time spent announcing against the window", async () => {
    const events = await enabled([hit]);
    const start = Date.now();
    const stop = await pauseBeforeNextTick({
      events,
      announce: () => vi.setSystemTime(Date.now() + 400),
      targets: [target],
      sleepMs: 60_000,
      intervalMs: 60_000,
      tickStartedAt: Date.now(),
      remainingMs: 1_000,
      recheck: false,
      label: "poll tick 1 / +0s",
    });
    expect(stop).toBe(true);
    expect(Date.now() - start).toBe(1_000);
  });

  it("stops when the window is already over, even with an event pending", async () => {
    const events = await enabled([hit]);
    expect(await pause(events, 0)).toBe(true);
  });

  it("still ticks on an event that settles inside a longer window", async () => {
    const events = await enabled([hit]);
    expect(await pause(events, 100_000)).toBe(false);
  });
});
