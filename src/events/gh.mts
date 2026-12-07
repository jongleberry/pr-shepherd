import { ownerOf } from "./health.mts";
import {
  ATTACHED,
  classify,
  envelopeOf,
  GH_EVENT_TYPES,
  onLines,
  onProcessEnd,
  reasonOf,
  type Failure,
  type GhChild,
  type GhSpawn,
} from "./gh-output.mts";
import type { EventEnvelope, EventTransport, TransportResult, WatchTarget } from "./types.mts";

interface Listener {
  target: WatchTarget;
  child: GhChild;
  attached: boolean;
  /** Recent stderr lines other than the attach status, for the failure reason. */
  stderr: string[];
}

const keyOf = (target: Pick<WatchTarget, "repo" | "pr">): string =>
  `${target.repo.toLowerCase()}#${target.pr}`;

/**
 * Waits on `gh event listen --follow`, one child per watched PR, kept across waits. Each child is
 * bound to its PR, so every line it prints is a wake for that PR.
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
  let reconnects = 0;
  let wake: (() => void) | undefined;
  // `--follow` never ends on its own: stop every child even when the run exits without `close`.
  const stopAll = (): void => {
    for (const key of listeners.keys()) stop(key);
  };
  const unhook = onProcessEnd(stopAll);

  const notify = (): void => {
    wake?.();
    wake = undefined;
  };

  function stop(key: string): void {
    const listener = listeners.get(key);
    if (!listener) return;
    listeners.delete(key);
    listener.child.kill("SIGTERM");
  }

  function start(target: WatchTarget): void {
    const key = keyOf(target);
    const resource = `https://github.com/${target.repo}/pull/${target.pr}`;
    const args = ["event", "listen", "--resource", resource, "--event", GH_EVENT_TYPES.join(",")];
    let child: GhChild;
    try {
      child = deps.spawn([...args, "--follow"]);
    } catch (error) {
      failures.push({
        kind: "account",
        reason: `could not start gh (${error instanceof Error ? error.message : "error"})`,
      });
      return;
    }
    const listener: Listener = { target, child, attached: false, stderr: [] };
    listeners.set(key, listener);
    const current = (): boolean => listeners.get(key) === listener;
    onLines(child.stdout, (line) => {
      if (!current()) return;
      buffer.push(envelopeOf(line, target, key));
      notify();
    });
    onLines(child.stderr, (line) => {
      if (!current()) return;
      if (!ATTACHED.test(line)) {
        listener.stderr = [...listener.stderr.slice(-4), line];
      } else if (!listener.attached) {
        listener.attached = true;
      } else {
        reconnects += 1;
        buffer.push({
          ...envelopeOf("", target, key),
          id: `gh-attach:${reconnects}`,
          event: "reconnect",
        });
        notify();
      }
    });
    child.on("error", (error) => {
      if (!current()) return;
      listeners.delete(key);
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      failures.push({
        kind: "account",
        reason: missing ? "gh is not installed" : `could not start gh (${error.message})`,
      });
      notify();
    });
    child.on("exit", (code) => {
      if (!current()) return;
      listeners.delete(key);
      const reason = reasonOf(listener.stderr, code);
      failures.push(
        listener.attached
          ? { kind: "unhealthy", reason: `gh event listen stopped: ${reason}` }
          : classify(ownerOf(target.repo), reason),
      );
      notify();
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
    for (const [key, listener] of listeners) {
      if (disabled || uncoveredOwners.has(ownerOf(listener.target.repo))) stop(key);
    }
    return unhealthy;
  }

  return {
    intervalMs: 0,
    ready(scopes) {
      settle();
      if (disabled) return false;
      const targets = scopes.flatMap((scope) => scope.targets);
      const wanted = new Map(targets.map((target) => [keyOf(target), target]));
      for (const key of listeners.keys()) if (!wanted.has(key)) stop(key);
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
    close() {
      unhook();
      stopAll();
    },
  };
}
