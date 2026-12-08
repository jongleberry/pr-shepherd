import { describe, expect, it, vi } from "vitest";
import type { EventTransport } from "../events/types.mts";

vi.mock("../config/load.mts", () => ({
  loadConfig: () => ({ events: { source: "hook-harness", "fallback-interval-seconds": 300 } }),
}));
vi.mock("../events/hook-harness.mts", () => ({ createHookHarnessTransport: vi.fn() }));
vi.mock("../log/log-file.mts", () => ({ appendEntry: vi.fn() }));

import { createHookHarnessTransport } from "../events/hook-harness.mts";
import { finishEnded, withPollEvents, type PollEvents } from "./poll-events.mts";

function useTransport(extra: Partial<EventTransport>): EventTransport {
  const order: string[] = [];
  const transport: EventTransport = {
    poll: vi.fn(async () => ({ events: [] })),
    close: vi.fn(() => void order.push("close")),
    ...extra,
  };
  vi.mocked(createHookHarnessTransport).mockResolvedValue(transport);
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

  it("reads the kept subscriptions after the source closed, so a lookup finishing in the drain counts", async () => {
    const order: string[] = [];
    useTransport({
      drain: vi.fn(async () => void order.push("drain")),
      close: vi.fn(() => void order.push("close")),
      kept: () => {
        order.push("kept");
        return [{ repo: "a/b", pr: 3, id: "sub_late" }];
      },
    });
    const result = await withPollEvents(false, async () => ({ pr: 3 }));
    expect(order).toEqual(["drain", "close", "kept"]);
    expect(result).toEqual({ pr: 3, eventSubscriptions: [{ repo: "a/b", pr: 3, id: "sub_late" }] });
  });

  it("closes the source and rethrows when the poll fails, reading nothing kept", async () => {
    const kept = vi.fn(() => []);
    const transport = useTransport({ kept });
    await expect(
      withPollEvents(false, async () => {
        throw new Error("poll failed");
      }),
    ).rejects.toThrow("poll failed");
    expect(transport.close).toHaveBeenCalledOnce();
    expect(kept).not.toHaveBeenCalled();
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
