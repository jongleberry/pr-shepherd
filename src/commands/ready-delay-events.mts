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
 * Seconds since the delay's anchor: the newest PR event when known (even before a sweep writes
 * the marker), else the marker.
 */
export function elapsedSince(
  now: number,
  readySince: number,
  lastEventAtUnix: number | undefined,
): number {
  return now - (lastEventAtUnix === undefined ? readySince : Math.min(lastEventAtUnix, now));
}
