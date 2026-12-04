import type { RestMergeOptions } from "../github/rest-merge.mts";
import { readQueueRemovalAcknowledgment } from "../state/queue-removal-ack.mts";
import type { MergeRequestRecord } from "../state/merge-request.mts";

/**
 * The retry an unreadable `default` status named (`direct_merge` with a method, same head)
 * supersedes that request; both are SHA-guarded, so a late execution of the old one only makes
 * the new one a refused no-op. The successor records the old UUID (`claimMergeRequestLocked`).
 */
export function supersedesUnreadableDefault(
  existing: MergeRequestRecord | null,
  options: RestMergeOptions,
): boolean {
  return Boolean(
    existing?.statusUnreadable &&
    !existing.syncMergeSent &&
    !existing.stackHeads &&
    !existing.options.expectedStack &&
    existing.options.mergeAction === "default" &&
    options.mergeAction === "direct_merge" &&
    options.mergeMethod &&
    !options.expectedStack &&
    existing.options.requireSha === options.requireSha,
  );
}

/**
 * An acknowledged CI queue removal of this head, later than the second its submit PUT was sent (`submittedAtUnix`; a request that only became `enqueued` on a resumed status read has none, so the request start),  retires that
 * enqueue: the request is no longer in the queue, so a fresh, fully revalidated one may be sent.
 */
export async function acknowledgedQueueRemoval(
  key: { owner: string; repo: string; pr: number },
  existing: MergeRequestRecord | null,
  options: RestMergeOptions,
): Promise<boolean> {
  if (!existing || existing.uncertain || existing.response?.status !== "enqueued") return false;
  const ack = await readQueueRemovalAcknowledgment(key);
  return (
    ack !== null &&
    ack.headSha === options.requireSha &&
    existing.options.requireSha === options.requireSha &&
    ack.removedAtUnix > (existing.submittedAtUnix ?? existing.startedAtUnix)
  );
}
