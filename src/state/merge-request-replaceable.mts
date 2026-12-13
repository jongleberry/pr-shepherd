import type { MergeRequestRecord } from "./merge-request.mts";

/**
 * Whether a recorded request is finished for good, so a new request for `requireSha` may take its
 * place: a definite failure, or an enqueue the queue no longer holds (the queue binds an entry to
 * its head, so a head change or an acknowledged removal leaves no live entry). An uncertain
 * request never is. The one eligibility rule both the replacement decision and the locked claim
 * apply.
 */
export function isReplaceableRequest(
  previous: MergeRequestRecord,
  requireSha: string,
  removalAcknowledged: boolean,
): boolean {
  if (previous.uncertain) return false;
  if (previous.response?.status === "failed") return true;
  return (
    previous.response?.status === "enqueued" &&
    (removalAcknowledged || previous.options.requireSha !== requireSha)
  );
}
