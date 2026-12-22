import { readHeadMoveSince } from "../github/activity-push-time.mts";
import type { BatchPrData, MergeQueueReport } from "../types.mts";

type RequestHeadFields = Pick<MergeQueueReport, "headChangedSinceRequest" | "headChangeUnknown">;

/**
 * Whether the PR head moved after its active auto-merge request or queue entry was made. GitHub
 * merges whatever head the PR has, and `--match-head-commit` is checked only when the command runs.
 * The Activity API dates the push and names the replaced head; when it cannot be read, the head's
 * first pull_request check or latest force-push decides.
 */
export async function headChangeSinceRequest(batch: BatchPrData): Promise<RequestHeadFields> {
  if (!batch.isInMergeQueue && !batch.autoMergeRequest) return {};
  const requestedAtUnix = batch.mergeRequestedAtUnix;
  if (requestedAtUnix === undefined) return { headChangeUnknown: true };
  const move = await readHeadMoveSince(
    { repo: batch.headRepoWithOwner, ref: batch.headRefName, oid: batch.headRefOid },
    requestedAtUnix,
  );
  if (move === false) return {};
  if (move) {
    return {
      headChangedSinceRequest: {
        requestedAtUnix,
        currentHead: batch.headRefOid,
        pushedAtUnix: move.pushedAtUnix,
        ...(move.previousOid && { headAtRequest: move.previousOid }),
      },
    };
  }
  const checkedAt = batch.headPushedAtUnix;
  const pushedAtUnix = Math.max(checkedAt ?? 0, batch.headForcePushedAtUnix ?? 0);
  if (pushedAtUnix > requestedAtUnix)
    return {
      headChangedSinceRequest: { requestedAtUnix, currentHead: batch.headRefOid, pushedAtUnix },
    };
  // An old force-push says nothing about a later ordinary push; only a check on this head does.
  return checkedAt === undefined ? { headChangeUnknown: true } : {};
}
