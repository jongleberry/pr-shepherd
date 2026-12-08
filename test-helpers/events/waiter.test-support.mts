import { vi } from "vitest";
import type {
  EventEnvelope,
  EventTransport,
  OwnerScope,
  TransportResult,
  WatchTarget,
} from "../../src/events/types.mts";
import { createEventWaiter } from "../../src/events/waiter.mts";

export const target: WatchTarget = { repo: "acme/widgets", pr: 7, baseRef: "main" };
export const hit: EventEnvelope = {
  id: "hit",
  event: "check_suite",
  action: "completed",
  repo: "acme/widgets",
  prs: [7],
  headSha: null,
  headRef: null,
  baseRef: null,
};
export const miss = (id: string): EventEnvelope => ({ ...hit, id, prs: [99] });

/**
 * A virtual clock: sleeping advances time. The transport blocks like a real one: a poll with no
 * new `hit` returns after at most `QUIET_POLL_MS`, and one with a new `hit` returns at once.
 */
const QUIET_POLL_MS = 15_000;
type WaitRequest = Parameters<ReturnType<typeof createEventWaiter>["wait"]>[0];

export function harness(
  script: Array<TransportResult | ((scopes: OwnerScope[], waitMs: number) => TransportResult)>,
  { fallbackMs = 300_000 } = {},
) {
  let clock = 1_000_000;
  const notes: string[] = [];
  const polls: Array<{ at: number; scopes: OwnerScope[]; waitMs: number }> = [];
  const delivered = new Set<string>();
  const transport: EventTransport = {
    async poll(scopes, waitMs) {
      polls.push({ at: clock, scopes, waitMs });
      const next = script.length > 1 ? script.shift()! : script[0]!;
      const result = typeof next === "function" ? next(scopes, waitMs) : next;
      if (!result.events.some((event) => event === hit && !delivered.has(event.id)))
        clock += Math.min(QUIET_POLL_MS, waitMs);
      for (const event of result.events) delivered.add(event.id);
      return result;
    },
    close: vi.fn(),
  };
  const waiter = createEventWaiter({
    transport,
    fallbackMs,
    deps: {
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    },
    note: (message) => notes.push(message),
  });
  const request = (overrides: Partial<WaitRequest> = {}): WaitRequest => ({
    targets: [target],
    sleepMs: 60_000,
    windowMs: Infinity,
    recheck: false,
    minGapMs: 15_000,
    tickStartedAt: clock,
    ...overrides,
  });
  return { waiter, transport, notes, polls, request, now: () => clock };
}
