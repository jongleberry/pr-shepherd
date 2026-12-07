import { ownerOf } from "./health.mts";
import {
  ATTACHED,
  classify,
  envelopeOf,
  onLines,
  reasonOf,
  type Failure,
  type GhChild,
  type GhSpawn,
} from "./gh-output.mts";
import type { EventEnvelope, WatchTarget } from "./types.mts";

export interface Listener {
  key: string;
  target: WatchTarget;
  /** Unset while the subscription is still being found or created. */
  child?: GhChild;
  subscription?: { id: string; owned: boolean };
  attached: boolean;
  /** Recent stderr lines other than the attach status, for the failure reason. */
  stderr: string[];
}

export interface ListenHooks {
  /** False once the transport stopped this listener; its later output is ignored. */
  current(): boolean;
  emit(event: EventEnvelope): void;
  /** The listener is over: release it, then record why. */
  fail(failure: Failure): void;
}

export const keyOf = (target: Pick<WatchTarget, "repo" | "pr">): string =>
  `${target.repo.toLowerCase()}#${target.pr}`;

let reconnects = 0;

/**
 * Start `gh event listen --follow` on the listener's subscription. The first attach line only
 * marks it attached; a later one is a reconnect, which gh does not replay, so it is a wake.
 */
export function listenOn(spawn: GhSpawn, listener: Listener, hooks: ListenHooks): void {
  const { key, target } = listener;
  const args = ["event", "listen", "--subscription", listener.subscription!.id, "--follow"];
  let child: GhChild;
  try {
    child = spawn(args);
  } catch (error) {
    const reason = `could not start gh (${error instanceof Error ? error.message : "error"})`;
    hooks.fail({ kind: "account", reason });
    return;
  }
  listener.child = child;
  onLines(child.stdout, (line) => {
    if (hooks.current()) hooks.emit(envelopeOf(line, target, key));
  });
  onLines(child.stderr, (line) => {
    if (!hooks.current()) return;
    if (!ATTACHED.test(line)) {
      listener.stderr = [...listener.stderr.slice(-4), line];
    } else if (!listener.attached) {
      listener.attached = true;
    } else {
      reconnects += 1;
      hooks.emit({
        ...envelopeOf("", target, key),
        id: `gh-attach:${reconnects}`,
        event: "reconnect",
      });
    }
  });
  child.on("error", (error) => {
    if (!hooks.current()) return;
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    hooks.fail({
      kind: "account",
      reason: missing ? "gh is not installed" : `could not start gh (${error.message})`,
    });
  });
  // `close`, not `exit`: the reason is in stderr, which can still be arriving at `exit`.
  child.on("close", (code) => {
    if (!hooks.current()) return;
    const reason = reasonOf(listener.stderr, code);
    hooks.fail(
      listener.attached
        ? { kind: "unhealthy", reason: `gh event listen stopped: ${reason}` }
        : classify(ownerOf(target.repo), reason),
    );
  });
}
