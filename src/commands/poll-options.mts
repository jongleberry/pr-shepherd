import type { IterateCommandOptions, IterateResult } from "../types.mts";

export interface PollCommandOptions extends IterateCommandOptions {
  intervalSeconds: number;
  timeoutSeconds: number;
  /** Settle window after first TRIAGE before returning. Default 60. 0 disables. */
  debounceSeconds?: number;
  quietStatus?: boolean;
  untilTerminal?: boolean;
  /** Runs before every tick; the per-PR watcher lock uses it to stop a watcher that lost its lock. */
  beforeTick?: () => void;
}

export type Announce = (sleepMs: number, viaEvents: boolean) => void;

/** A tick a single-PR poll sleeps on instead of returning. */
export type HeldResult = Extract<IterateResult, { action: "wait" | "ready" }>;

/**
 * Whether a single-PR poll sleeps on this tick rather than returning it: `wait` until the
 * debounce window ends (always under `--until-terminal`), and `ready` under `--until-terminal`
 * while its countdown moves. A `ready` tick right after another on the same head with exactly the
 * same time left (an unwritable ready-delay marker restarts the full delay every tick) is returned
 * instead; a new head or a new PR event restarts the countdown legitimately. The poll itself returns a
 * tick once, before asking this, when the head moved after its merge was requested or new
 * feedback is held while the PR is queued.
 */
export function holdsPoll(
  result: IterateResult,
  pastDebounce: boolean,
  untilTerminal: boolean,
  previous?: IterateResult,
): result is HeldResult {
  if (result.action === "ready") {
    const stalled =
      previous?.action === "ready" &&
      previous.headSha === result.headSha &&
      result.remainingSeconds === previous.remainingSeconds;
    return untilTerminal && !stalled;
  }
  return result.action === "wait" && (!pastDebounce || untilTerminal);
}
