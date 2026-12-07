import type { IterateResult } from "../types.mts";
import type { HeldResult } from "./poll-options.mts";

function label(result: HeldResult): string {
  return result.action.toUpperCase();
}

function writeTickProgress(
  tick: number,
  elapsedSeconds: number,
  result: HeldResult,
  detail: string,
): void {
  process.stderr.write(`[poll tick ${tick} / +${elapsedSeconds}s] ${label(result)} — ${detail}\n`);
}

function waitReason(result: HeldResult): string {
  return result.log.replace(/^(?:WAIT|READY): /, "");
}

function waitSignature(result: HeldResult): string {
  const activity = result.activity ?? {
    commitCount: 0,
    reviewRoundCount: 0,
    latestCommitCommittedAtUnix: null,
    reviewItemsSinceLatestCommit: [],
  };
  return JSON.stringify({
    action: result.action,
    status: result.status,
    mergeStateStatus: result.mergeStateStatus,
    reviewDecision: result.reviewDecision,
    state: result.state,
    active: (result.inProgressChecks ?? []).map((c) => [c.name, c.status, c.runId]),
    commitCount: activity.commitCount,
    latestCommitCommittedAtUnix: activity.latestCommitCommittedAtUnix,
    reviewRoundCount: activity.reviewRoundCount,
    reviewItemsSinceLatestCommit: activity.reviewItemsSinceLatestCommit.length,
  });
}

function writeQuietStatus(
  tick: number,
  elapsedSeconds: number,
  sleepSeconds: number,
  result: HeldResult,
  viaEvents: boolean,
): void {
  const activeChecks = result.inProgressChecks ?? [];
  const activeCheckText = activeChecks.map((c) => `${c.name} (${c.status})`).join(", ");
  const active = activeChecks.length > 0 ? ` · active: ${activeCheckText}` : "";
  const commitCount = result.activity?.commitCount ?? 0;
  const reviewItems = result.activity?.reviewItemsSinceLatestCommit.length ?? 0;
  const reviewRounds = result.activity?.reviewRoundCount ?? 0;
  const commitSeg = commitCount > 0 ? ` · ${commitCount} commits` : "";
  const reviewRoundSeg = reviewRounds > 0 ? ` · ${reviewRounds} review rounds` : "";
  const reviewSeg = reviewItems > 0 ? ` · ${reviewItems} review items since latest commit` : "";
  process.stderr.write(
    `[poll tick ${tick} / +${elapsedSeconds}s] ${label(result)} ${result.status}/${result.mergeStateStatus}/${result.reviewDecision ?? "NO_REVIEW_DECISION"}${active}${commitSeg}${reviewRoundSeg}${reviewSeg} — ${viaEvents ? "waiting for an event" : `sleeping ${sleepSeconds}s`}\n`,
  );
}

export function writeWaitProgress(opts: {
  tick: number;
  elapsedMs: number;
  sleepMs: number;
  /** The pause waits for an event-source event, so `sleepMs` is not its length. */
  viaEvents?: boolean;
  result: HeldResult;
  quietStatus: boolean;
  verbose: boolean;
  lastWaitSignature: string | null;
}): string | null {
  const elapsedSeconds = Math.round(opts.elapsedMs / 1000);
  const sleepSeconds = Math.round(opts.sleepMs / 1000);
  if (!opts.quietStatus) {
    const reason = waitReason(opts.result);
    // The tick interval is the caller's own `--interval`; only verbose mode repeats it.
    writeTickProgress(
      opts.tick,
      elapsedSeconds,
      opts.result,
      opts.verbose
        ? `${reason} — ${opts.viaEvents ? "waiting for an event" : `sleeping ${sleepSeconds}s`}`
        : reason,
    );
    return opts.lastWaitSignature;
  }
  const signature = waitSignature(opts.result);
  if (signature !== opts.lastWaitSignature) {
    writeQuietStatus(opts.tick, elapsedSeconds, sleepSeconds, opts.result, opts.viaEvents === true);
  }
  return signature;
}

export function writeDebounceProgress(tick: number, elapsedMs: number, remainingMs: number): void {
  const elapsedSeconds = Math.round(elapsedMs / 1000);
  const remainingSeconds = Math.round(remainingMs / 1000);
  process.stderr.write(
    `[poll tick ${tick} / +${elapsedSeconds}s] TRIAGE — debounce ${remainingSeconds}s remaining\n`,
  );
}

export function writeRuleAutoResolveProgress(result: IterateResult): void {
  if (result.ruleAutoResolve?.summary) process.stderr.write(`${result.ruleAutoResolve.summary}\n`);
}
