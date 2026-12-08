import { elapseQuietPoll } from "../../test-helpers/events/quiet-poll.test-support.mts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventTransport, TransportResult } from "../events/types.mts";

const state = vi.hoisted(() => ({
  config: { source: "hook-harness", "fallback-interval-seconds": 300 } as {
    source: string;
    "fallback-interval-seconds": number;
  },
}));
vi.mock("../config/load.mts", () => ({ loadConfig: () => ({ events: state.config }) }));
vi.mock("../events/hook-harness.mts", () => ({ createHookHarnessTransport: vi.fn() }));
vi.mock("../log/log-file.mts", () => ({ appendEntry: vi.fn() }));
vi.mock("../util/sleep.mts", () => ({
  sleep: vi.fn(async (ms: number) => {
    vi.setSystemTime(Date.now() + ms);
  }),
}));

import { createHookHarnessTransport } from "../events/hook-harness.mts";
import { aggregateTargets, onePrTargets, withPollEvents, type PollEvents } from "./poll-events.mts";

let stderr: ReturnType<typeof vi.spyOn>;

function fakeTransport(results: TransportResult[]): EventTransport {
  return {
    poll: vi.fn(async (_scopes, waitMs) => {
      elapseQuietPoll(waitMs);
      return results.length > 1 ? results.shift()! : results[0]!;
    }),
    close: vi.fn(),
  };
}

async function enabled(results: TransportResult[], verbose = false): Promise<PollEvents> {
  vi.mocked(createHookHarnessTransport).mockResolvedValue(fakeTransport(results));
  let events: PollEvents | undefined;
  await withPollEvents(verbose, async (value) => {
    events = value;
  });
  return events!;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_000_000);
  state.config = { source: "hook-harness", "fallback-interval-seconds": 300 };
  stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});
afterEach(() => {
  vi.useRealTimers();
  stderr.mockRestore();
});

describe("withPollEvents", () => {
  it("passes undefined and resolves nothing when events.source is none", async () => {
    state.config = { source: "none", "fallback-interval-seconds": 300 };
    const run = vi.fn(async (events: PollEvents | undefined) => events);
    expect(await withPollEvents(false, run)).toBeUndefined();
    expect(createHookHarnessTransport).not.toHaveBeenCalled();
  });

  it("fails at startup when the transport cannot resolve a source", async () => {
    vi.mocked(createHookHarnessTransport).mockRejectedValue(new Error("no login"));
    const run = vi.fn();
    await expect(withPollEvents(false, run)).rejects.toThrow("no login");
    expect(run).not.toHaveBeenCalled();
  });

  it("captures the start time before the transport resolves its source", async () => {
    await enabled([{ events: [] }]);
    expect(vi.mocked(createHookHarnessTransport)).toHaveBeenCalledWith(1_000_000);
  });

  it("closes the source when the run finishes or throws", async () => {
    const transport = fakeTransport([{ events: [] }]);
    vi.mocked(createHookHarnessTransport).mockResolvedValue(transport);
    await withPollEvents(false, async () => {});
    await expect(
      withPollEvents(false, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(transport.close).toHaveBeenCalledTimes(2);
  });
});

describe("targets", () => {
  it("builds the single-PR target from the tick's head data", () => {
    expect(
      onePrTargets({ repo: "a/b", pr: 3, baseBranch: "main" }, { headSha: "s", headRef: "h" }),
    ).toEqual([{ repo: "a/b", pr: 3, baseRef: "main", headSha: "s", headRef: "h" }]);
    expect(onePrTargets({ repo: "a/b", pr: 3, baseBranch: "main" }, {})).toEqual([
      { repo: "a/b", pr: 3, baseRef: "main" },
    ]);
  });

  it("builds aggregate targets from open PRs only", () => {
    const row = (pr: number, state: string) => ({
      repo: "a/b",
      pr,
      state,
      headRefOid: `sha${pr}`,
      headRefName: `h${pr}`,
      baseRefName: "main",
    });
    expect(aggregateTargets({ prs: [row(1, "OPEN"), row(2, "MERGED")] } as never)).toEqual([
      { repo: "a/b", pr: 1, headSha: "sha1", headRef: "h1", baseRef: "main" },
    ]);
  });
});
