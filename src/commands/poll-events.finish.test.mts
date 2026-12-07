import { describe, expect, it, vi } from "vitest";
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

import { resolveEventsSource } from "../events/config.mts";
import { createRelayTransport } from "../events/relay.mts";
import { finishEnded, withPollEvents, type PollEvents } from "./poll-events.mts";

function useTransport(extra: Partial<EventTransport>): EventTransport {
  const order: string[] = [];
  const transport: EventTransport = {
    intervalMs: 0,
    poll: vi.fn(async () => ({ events: [] })),
    close: vi.fn(() => void order.push("close")),
    ...extra,
  };
  vi.mocked(resolveEventsSource).mockReturnValue({ kind: "relay", url: "https://r", token: "t" });
  vi.mocked(createRelayTransport).mockReturnValue(transport);
  return transport;
}

describe("withPollEvents subscription lifecycle", () => {
  it("passes finish through and drains pending cleanups before closing", async () => {
    const order: string[] = [];
    const finish = vi.fn();
    useTransport({
      finish,
      drain: vi.fn(async () => {
        await Promise.resolve();
        order.push("drain");
      }),
      close: vi.fn(() => void order.push("close")),
    });
    await withPollEvents(false, async (events) => {
      events!.finish([{ repo: "a/b", pr: 3 }]);
    });
    expect(finish).toHaveBeenCalledWith([{ repo: "a/b", pr: 3 }]);
    expect(order).toEqual(["drain", "close"]);
  });

  it("closes a source that has no cleanup to wait for", async () => {
    const transport = useTransport({});
    await withPollEvents(false, async (events) => {
      events!.finish([{ repo: "a/b", pr: 3 }]);
    });
    expect(transport.close).toHaveBeenCalledOnce();
  });

  it("names the subscriptions left in place on the result", async () => {
    useTransport({ kept: () => [{ repo: "a/b", pr: 3, id: "sub_1" }] });
    const result = await withPollEvents(false, async () => ({ pr: 3 }));
    expect(result).toEqual({ pr: 3, eventSubscriptions: [{ repo: "a/b", pr: 3, id: "sub_1" }] });
  });

  it("leaves the result alone when nothing was kept", async () => {
    useTransport({ kept: () => [] });
    const body = { pr: 3 };
    expect(await withPollEvents(false, async () => body)).toBe(body);
  });
});

describe("finishEnded", () => {
  const events = (): PollEvents => ({ finish: vi.fn() }) as unknown as PollEvents;

  it("passes only merged and closed PRs, by repo and number", () => {
    const target = events();
    finishEnded(target, [
      { repo: "a/b", pr: 1, state: "OPEN" },
      { repo: "a/b", pr: 2, state: "MERGED" },
      { repo: "a/b", pr: 3, state: "CLOSED" },
      { repo: "a/b", pr: 4, state: "UNKNOWN" },
    ]);
    expect(target.finish).toHaveBeenCalledWith([
      { repo: "a/b", pr: 2 },
      { repo: "a/b", pr: 3 },
    ]);
  });

  it("says nothing when no PR ended, or when events are off", () => {
    const target = events();
    finishEnded(target, [{ repo: "a/b", pr: 1, state: "OPEN" }]);
    expect(target.finish).not.toHaveBeenCalled();
    expect(() => finishEnded(undefined, [{ repo: "a/b", pr: 1, state: "MERGED" }])).not.toThrow();
  });
});
