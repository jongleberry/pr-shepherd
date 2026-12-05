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
 * debounce window ends (always under `--until-terminal`), and `ready` under `--until-terminal`.
 */
export function holdsPoll(
  result: IterateResult,
  pastDebounce: boolean,
  untilTerminal: boolean,
): result is HeldResult {
  if (result.action === "ready") return untilTerminal;
  return result.action === "wait" && (!pastDebounce || untilTerminal);
}
