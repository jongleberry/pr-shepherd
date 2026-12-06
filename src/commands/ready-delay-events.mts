import type { BatchPrData, CheckRun } from "../types.mts";

/**
 * The newest of the four PR events the ready delay counts from: a push of the current head, a
 * review or comment, a CI completion, and a draft being marked ready. Returns undefined unless
 * all four classes are known on this read, because a wrongly early start silently defeats the
 * delay while a wrongly late one only behaves like the first-clean-sweep marker. A REST read
 * carries them only when the ready delay is configured and the timeline was read in full.
 */
export function computeLastEventAtUnix(
  batch: Pick<
    BatchPrData,
    "lastPushAtUnix" | "lastFeedbackAtUnix" | "readyForReviewAtUnix" | "unreadNodes"
  >,
  checks: {
    passing: readonly CheckRun[];
    failing: readonly CheckRun[];
  },
): number | undefined {
  if (batch.unreadNodes?.checks || batch.unreadNodes?.feedback) return undefined;
  if (batch.lastPushAtUnix === undefined || batch.readyForReviewAtUnix === undefined) {
    return undefined;
  }
  const times = [batch.lastPushAtUnix];
  if (batch.readyForReviewAtUnix !== null) times.push(batch.readyForReviewAtUnix);
  if (batch.lastFeedbackAtUnix !== undefined) times.push(batch.lastFeedbackAtUnix);
  for (const check of [...checks.passing, ...checks.failing]) {
    // A status context has only a creation time; a check run without a completion time is
    // unknown, since its suite's creation can predate the completion by more than the delay.
    const at =
      check.completedAtUnix ??
      (check.source === "status_context" ? check.createdAtUnix : undefined);
    // A counted check with no time could be the newest event.
    if (at === undefined || at <= 0) return undefined;
    times.push(at);
  }
  return Math.max(...times);
}

/**
 * The newest event time this read does know, for when `computeLastEventAtUnix` cannot vouch for
 * all four classes. It is only a floor: a known event newer than the marker (a CI rerun that
 * finished after the first clean sweep) must still restart the quiet period on the fallback.
 */
export function computeKnownEventFloorUnix(
  batch: Pick<BatchPrData, "lastPushAtUnix" | "lastFeedbackAtUnix" | "readyForReviewAtUnix">,
  checks: { passing: readonly CheckRun[]; failing: readonly CheckRun[] },
): number | undefined {
  const times = [batch.lastPushAtUnix, batch.lastFeedbackAtUnix, batch.readyForReviewAtUnix];
  for (const check of [...checks.passing, ...checks.failing]) {
    times.push(
      check.completedAtUnix ??
        (check.source === "status_context" ? check.createdAtUnix : undefined),
    );
  }
  const known = times.filter((at): at is number => typeof at === "number" && at > 0);
  return known.length > 0 ? Math.max(...known) : undefined;
}

/**
 * Seconds since the delay's anchor: the newest PR event when all are known (even before a sweep
 * writes the marker), else the later of the marker and the newest known event.
 */
export function elapsedSince(
  now: number,
  readySince: number,
  events: { lastEventAtUnix?: number; knownEventFloorUnix?: number },
): number {
  const anchor = events.lastEventAtUnix ?? Math.max(readySince, events.knownEventFloorUnix ?? 0);
  return now - Math.min(anchor, now);
}
