import { readHeadMoveSince } from "../github/activity-push-time.mts";
import type { BatchPrData, MergeQueueReport } from "../types.mts";

type RequestHeadFields = Pick<MergeQueueReport, "headChangedSinceRequest" | "headChangeUnknown">;

/**
 * Whether the PR head moved after its active auto-merge request or queue entry was made. GitHub
 * merges whatever head the PR has, and `--match-head-commit` is checked only when the command runs.
 * The Activity API dates the push and names the replaced head. When it cannot be read, only a later
 * force-push proves a move, and only a check on this head before the request proves there was none.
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
  const pushedAtUnix = batch.headForcePushedAtUnix;
  if (pushedAtUnix !== undefined && pushedAtUnix > requestedAtUnix)
    return {
      headChangedSinceRequest: { requestedAtUnix, currentHead: batch.headRefOid, pushedAtUnix },
    };
  // A later first check may come from a label or reopen on an unchanged head.
  const checkedAt = batch.headPushedAtUnix;
  return checkedAt !== undefined && checkedAt <= requestedAtUnix ? {} : { headChangeUnknown: true };
}
