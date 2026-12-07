import { createHealth, ownerOf } from "./health.mts";
import { filtersFor } from "./filters.mts";
import { matchesAny } from "./matcher.mts";
import type {
  EventDeps,
  EventEnvelope,
  EventTransport,
  KeptSubscription,
  OwnerScope,
  WatchTarget,
} from "./types.mts";

/** After the first matching event, wait this long so a burst becomes one tick. */
const SETTLE_MS = 10_000;
const SEEN_LIMIT = 2000;

interface WaitRequest {
  targets: readonly WatchTarget[];
  /** The plain sleep: `poll.interval-seconds` raised by any quota band. */
  sleepMs: number;
  /** Time left in the poll window; `Infinity` for `--until-terminal`. */
  windowMs: number;
  /** GitHub is still recomputing mergeability: keep the plain recheck cadence. */
  recheck: boolean;
  /** Earliest gap after `tickStartedAt` before the next tick may start. */
  minGapMs: number;
  tickStartedAt: number;
  /**
   * Epoch ms of a time-based deadline no event announces (the stall timeout). It caps the healthy
   * wait, but never below `sleepMs`.
   */
  deadlineAt?: number;
}

export type Wake = { kind: "event"; event: EventEnvelope } | { kind: "timer" };

interface WaitOutcome {
  wake: Wake;
  /** The source was lost during this wait, so the plain deadline applied. */
  degraded: boolean;
}

export interface EventWaiter {
  /**
   * False once an owner is known uncovered, or while the transport is not ready for these
   * targets: the caller keeps today's plain polling.
   */
  engaged(targets: readonly WatchTarget[]): boolean;
  wait(request: WaitRequest): Promise<WaitOutcome>;
  /** Report merged or closed PRs so the source can clean up their subscriptions. */
  finish(targets: readonly WatchTarget[]): void;
  kept(): KeptSubscription[];
  /** Let pending `finish` cleanups complete before `close`. */
  drain(): Promise<void>;
  close(): void;
}

function scopesOf(targets: readonly WatchTarget[]): OwnerScope[] {
  const byOwner = new Map<string, WatchTarget[]>();
  for (const target of targets) {
    const owner = ownerOf(target.repo);
    byOwner.set(owner, [...(byOwner.get(owner) ?? []), target]);
  }
  return [...byOwner].map(([owner, owned]) => ({
    owner,
    repos: [...new Set(owned.map((target) => target.repo.toLowerCase()))],
    filters: filtersFor(owned),
    targets: owned,
  }));
}

/**
 * Wait for an event that matches a watched PR, or a deadline. The healthy deadline is the
 * fallback interval; once the source fails the plain `sleepMs` applies from the start of the wait.
 * Events are wake signals only: the caller always runs a full tick afterwards.
 */
export function createEventWaiter(options: {
  transport: EventTransport;
  fallbackMs: number;
  deps: Pick<EventDeps, "now" | "sleep">;
  note: (message: string) => void;
}): EventWaiter {
  const { transport, fallbackMs, deps } = options;
  const health = createHealth(options.note);
  const seen = new Set<string>();

  const fresh = (events: EventEnvelope[]): EventEnvelope[] =>
    events.filter((event) => {
      if (seen.has(event.id)) return false;
      seen.add(event.id);
      if (seen.size > SEEN_LIMIT) seen.delete(seen.values().next().value!);
      return true;
    });

  return {
    engaged: (targets) => health.covers(targets) && (transport.ready?.(scopesOf(targets)) ?? true),
    async wait(request) {
      const scopes = scopesOf(request.targets);
      const start = deps.now();
      const capped =
        request.deadlineAt === undefined
          ? fallbackMs
          : Math.min(fallbackMs, request.deadlineAt - start);
      const healthyMs = request.recheck ? request.sleepMs : Math.max(request.sleepMs, capped);
      const deadline = (degraded: boolean): number =>
        start + Math.min(degraded ? request.sleepMs : healthyMs, request.windowMs);
      let degraded = false;
      while (true) {
        const result = await transport.poll(scopes, Math.max(deadline(degraded) - deps.now(), 0));
        if (result.notice) options.note(result.notice);
        for (const { owner, reason } of result.uncovered ?? []) health.markUncovered(owner, reason);
        if (result.uncovered || result.unhealthy) degraded = true;
        if (result.unhealthy) health.markUnhealthy(result.unhealthy);
        else if (!result.uncovered) health.markHealthy();
        const hit = fresh(result.events).find((event) => matchesAny(event, request.targets));
        if (hit) {
          const hitAt = deps.now();
          // A time-based deadline also ends the settle window; the minimum gap still holds.
          const settleEnd = Math.min(hitAt + SETTLE_MS, request.deadlineAt ?? Infinity);
          const settled = Math.max(settleEnd, request.tickStartedAt + request.minGapMs);
          const wakeAt = Math.min(settled, Math.max(start + request.windowMs, hitAt));
          await deps.sleep(Math.max(wakeAt - hitAt, 0));
          return { wake: { kind: "event", event: hit }, degraded };
        }
        const left = deadline(degraded) - deps.now();
        if (left <= 0) return { wake: { kind: "timer" }, degraded };
        if (degraded) {
          await deps.sleep(left);
          return { wake: { kind: "timer" }, degraded };
        }
        if (transport.intervalMs > 0) await deps.sleep(Math.min(transport.intervalMs, left));
      }
    },
    finish: (targets) => transport.finish?.(targets),
    kept: () => transport.kept?.() ?? [],
    drain: async () => transport.drain?.(),
    close: () => transport.close(),
  };
}
