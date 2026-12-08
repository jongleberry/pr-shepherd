import { ownerOf } from "./health.mts";
import { classify, onProcessEnd, type Failure, type GhChild, type GhSpawn } from "./gh-output.mts";
import { keyOf, listenOn, type Listener } from "./gh-listen.mts";
import { createSubscriptionLedger } from "./gh-ledger.mts";
import { subscribe } from "./gh-subscriptions.mts";
import type { EventEnvelope, EventTransport, TransportResult, WatchTarget } from "./types.mts";

/** One event is enough to wake a wait; the cap only bounds a buffer no wait is draining. */
const MAX_BUFFERED = 100;

/**
 * Waits on `gh event listen --subscription <id> --follow`, one child per watched PR, kept across
 * waits. Each child is bound to its PR, so every line it prints is a wake for that PR. Stopping a
 * listener never deletes its subscription: other agents' listeners reuse it while the PR is open.
 * `finish` deletes the subscriptions of a PR that is merged or closed.
 *
 * `ready` starts the listeners and holds the event wait off until each has attached, so the poll
 * sleeps plain intervals meanwhile; the next tick then reads anything from before the attach. A
 * later attach is a reconnect, and gh replays nothing it missed while disconnected, so that is a
 * wake. A listener that cannot subscribe is noted once here and keeps the poll on plain intervals.
 */
export function createGhTransport(deps: {
  spawn: GhSpawn;
  note: (message: string) => void;
}): EventTransport {
  const listeners = new Map<string, Listener>();
  let buffer: EventEnvelope[] = [];
  let failures: Failure[] = [];
  let disabled = false;
  const uncoveredOwners = new Set<string>();
  let wake: (() => void) | undefined;
  let closed = false;
  // Every attached `gh` child, so ending the run also ends a list or create still in flight.
  const running = new Set<GhChild>();
  const spawn: GhSpawn = (args, options) => {
    const child = deps.spawn(args, options);
    if (!options?.detached) {
      running.add(child);
      child.on("close", () => running.delete(child));
    }
    return child;
  };
  // `--follow` never ends on its own: stop every child even when the run exits without `close`.
  const stopAll = (): void => {
    for (const listener of listeners.values()) release(listener);
    for (const child of running) child.kill("SIGTERM");
    running.clear();
  };
  const unhook = onProcessEnd(stopAll);
  const ledger = createSubscriptionLedger(spawn);

  const notify = (): void => {
    wake?.();
    wake = undefined;
  };

  /** Forget a listener and stop its child; its subscription stays for the PR's other listeners. */
  function release(listener: Listener): void {
    if (listeners.get(listener.key) === listener) listeners.delete(listener.key);
    if (listener.child) {
      listener.child.kill("SIGTERM");
      running.delete(listener.child);
    }
    listener.subscription = undefined;
  }

  function start(target: WatchTarget): void {
    const listener: Listener = { key: keyOf(target), target, attached: false, stderr: [] };
    listeners.set(listener.key, listener);
    ledger.watch(listener.key);
    const hooks = {
      current: () => listeners.get(listener.key) === listener,
      emit(event: EventEnvelope) {
        if (buffer.length < MAX_BUFFERED) buffer.push(event);
        notify();
      },
      fail(failure: Failure) {
        release(listener);
        failures.push(failure);
        notify();
      },
    };
    const resource = `https://github.com/${target.repo}/pull/${target.pr}`;
    void subscribe(spawn, resource, () => closed || !hooks.current()).then((subscription) => {
      if ("failure" in subscription) {
        if (!hooks.current()) return;
        const { failure: reason } = subscription;
        hooks.fail(
          subscription.account
            ? { kind: "account", reason }
            : subscription.transient
              ? { kind: "unhealthy", reason }
              : classify(ownerOf(target.repo), reason),
        );
        return;
      }
      listener.subscription = subscription;
      const recorded = ledger.use(
        listener.key,
        { repo: target.repo, pr: target.pr, id: subscription.id },
        subscription.created === true && !disabled,
      );
      if (recorded && hooks.current()) listenOn(spawn, listener, hooks);
      else release(listener);
    });
  }

  /** Apply queued failures; returns the last one's reason, which ends an event wait. */
  function settle(): string | undefined {
    let unhealthy: string | undefined;
    for (const failure of failures) {
      unhealthy = failure.reason;
      if (failure.kind === "owner") {
        if (!uncoveredOwners.has(failure.owner)) {
          deps.note(
            `events: gh cannot listen on ${failure.owner} (${failure.reason}); polling it normally`,
          );
        }
        uncoveredOwners.add(failure.owner);
      } else if (failure.kind === "account" && !disabled) {
        disabled = true;
        deps.note(`events: gh event listen is unavailable (${failure.reason}); polling normally`);
      }
    }
    failures = [];
    for (const listener of listeners.values()) {
      if (disabled || uncoveredOwners.has(ownerOf(listener.target.repo))) release(listener);
    }
    return unhealthy;
  }

  return {
    ready(scopes) {
      settle();
      if (disabled) return false;
      const targets = scopes.flatMap((scope) => scope.targets);
      const wanted = new Map(targets.map((target) => [keyOf(target), target]));
      for (const listener of listeners.values()) {
        if (!wanted.has(listener.key)) release(listener);
      }
      for (const [key, target] of wanted) {
        if (!listeners.has(key) && !uncoveredOwners.has(ownerOf(target.repo))) start(target);
      }
      settle();
      return (
        !disabled &&
        targets.length > 0 &&
        targets.every((target) => listeners.get(keyOf(target))?.attached === true)
      );
    },
    async poll(_scopes, waitMs): Promise<TransportResult> {
      if (buffer.length === 0 && failures.length === 0) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => done(), waitMs);
          const done = (): void => {
            clearTimeout(timer);
            resolve();
          };
          wake = done;
        });
      }
      wake = undefined;
      const events = buffer;
      buffer = [];
      const unhealthy = settle();
      return { events, ...(unhealthy !== undefined && { unhealthy }) };
    },
    finish(targets) {
      // Skipping the delete is intended once the source is off; the PR's end is still recorded.
      const canDelete = !disabled && !closed;
      for (const { repo, pr } of targets) ledger.finish(keyOf({ repo, pr }), repo, pr, canDelete);
    },
    kept: ledger.kept,
    drain: ledger.drain,
    close() {
      closed = true;
      unhook();
      stopAll();
    },
  };
}
