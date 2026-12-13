import type { RepoInfo } from "../github/client.mts";
import type { RestMergeOptions } from "../github/rest-merge.mts";
import {
  readQueueRemovalAcknowledgment,
  type QueueRemovalAcknowledgment,
} from "../state/queue-removal-ack.mts";
import type { MergeRequestRecord } from "../state/merge-request.mts";
import { recordTerminalStatus } from "./apply-merge-stale.mts";

type Key = { owner: string; repo: string; pr: number };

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
 * An acknowledged CI queue removal of this head, later than the second its submit PUT was sent (`submittedAtUnix`; a request that only became `enqueued` on a resumed status read has none, so the request start), retires that
 * enqueue: the request is no longer in the queue, so a fresh, fully revalidated one may be sent.
 * A request still recorded `pending` is never retired here; `refreshRemovedPendingRequest` first
 * records GitHub's own terminal answer for it.
 */
export async function acknowledgedQueueRemoval(
  key: Key,
  existing: MergeRequestRecord | null,
  options: RestMergeOptions,
): Promise<boolean> {
  if (!existing || existing.uncertain || existing.response?.status !== "enqueued") return false;
  return removalAcknowledgedSince(
    await readQueueRemovalAcknowledgment(key),
    existing,
    options,
    existing.submittedAtUnix ?? existing.startedAtUnix,
  );
}

/**
 * A same-head request still recorded `pending` whose removal from the queue was acknowledged after
 * it started: GitHub may have enqueued it since the last read, and its queue entry is now gone.
 * Read its status once and record a terminal answer for that same UUID and head, so the ordinary
 * replacement rule can retire it in this run instead of replaying GitHub's stale `enqueued`
 * (issue 993). A terminal answer another run's lock kept from being recorded returns `unrecorded`.
 * Anything else (still pending, another request or head, or a 403/404) leaves the record as it was
 * for the resume path. Without an acknowledgment, no request is made.
 */
export async function refreshRemovedPendingRequest(
  repo: RepoInfo,
  key: Key,
  existing: MergeRequestRecord | null,
  options: RestMergeOptions,
): Promise<{ record: MergeRequestRecord | null; unrecorded?: true }> {
  const unchanged = { record: existing };
  if (!existing || existing.uncertain || !existing.uuid || existing.response?.status !== "pending")
    return unchanged;
  const ack = await readQueueRemovalAcknowledgment(key);
  if (!removalAcknowledgedSince(ack, existing, options, existing.startedAtUnix)) return unchanged;
  const read = await recordTerminalStatus(repo, key, { ...existing, uuid: existing.uuid });
  // A terminal answer this run could not record must not fall through to the resume path, which
  // would replay it as the outcome; the caller refuses and the rerun reads it again.
  if (read.staleStatus === "unrecorded") return { record: existing, unrecorded: true };
  return { record: read.record };
}

function removalAcknowledgedSince(
  ack: QueueRemovalAcknowledgment | null,
  existing: MergeRequestRecord,
  options: RestMergeOptions,
  sinceUnix: number,
): boolean {
  return (
    ack !== null &&
    ack.headSha === options.requireSha &&
    existing.options.requireSha === options.requireSha &&
    ack.removedAtUnix > sinceUnix
  );
}
