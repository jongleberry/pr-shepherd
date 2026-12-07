import { describe, expect, it, vi } from "vitest";
import type { EventTransport } from "./types.mts";
import { createEventWaiter } from "./waiter.mts";

const waiterOver = (transport: EventTransport) =>
  createEventWaiter({
    transport,
    fallbackMs: 1000,
    deps: { now: () => 0, sleep: async () => {} },
    note: () => {},
  });
const base: EventTransport = { intervalMs: 0, poll: async () => ({ events: [] }), close: vi.fn() };

describe("EventWaiter subscription cleanup", () => {
  it("passes finish, kept, and drain through to the transport", async () => {
    const kept = [{ repo: "a/b", pr: 1, id: "sub_1" }];
    const transport = {
      ...base,
      finish: vi.fn(),
      kept: () => kept,
      drain: vi.fn(async () => {}),
    };
    const waiter = waiterOver(transport);
    waiter.finish([{ repo: "a/b", pr: 1 }]);
    expect(transport.finish).toHaveBeenCalledWith([{ repo: "a/b", pr: 1 }]);
    expect(waiter.kept()).toBe(kept);
    await waiter.drain();
    expect(transport.drain).toHaveBeenCalledOnce();
  });

  it("does nothing for a transport that keeps no subscriptions", async () => {
    const waiter = waiterOver(base);
    waiter.finish([{ repo: "a/b", pr: 1 }]);
    expect(waiter.kept()).toEqual([]);
    await expect(waiter.drain()).resolves.toBeUndefined();
  });
});
