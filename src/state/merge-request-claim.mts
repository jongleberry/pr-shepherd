import { rm } from "./guarded-fs.mts";
import { withMergeRequestLock } from "./merge-request-lock.mts";
import {
  claimMergeRequest,
  mergeRequestGeneration,
  mergeRequestStatusPath,
  readMergeRequest,
  replaceFailedMergeRequest,
  writeMergeRequest,
  writeMergeRequestStatus,
  type MergeRequestRecord,
} from "./merge-request.mts";

type Key = { owner: string; repo: string; pr: number };

/**
 * Take the PR's request path for `record` under the merge-request lock, only while it still holds
 * exactly `existing` (null: empty). A superseded request is replaced in one atomic rename that
 * carries its UUID forward, so the path is never vacant and its possibly outstanding job stays on
 * record. False means another process changed the path since it was read, or held the lock.
 */
export async function claimMergeRequestLocked(
  key: Key,
  existing: MergeRequestRecord | null,
  record: MergeRequestRecord,
  supersede: boolean,
  removalAcknowledged = false,
): Promise<boolean> {
  return withMergeRequestLock(
    key,
    async () => {
      if (JSON.stringify(await readMergeRequest(key)) !== JSON.stringify(existing)) return false;
      if (!existing) return claimMergeRequest(key, record);
      if (!supersede) return replaceFailedMergeRequest(key, existing, record, removalAcknowledged);
      await writeMergeRequest(key, {
        ...record,
        ...(existing.uuid && { supersededUuid: existing.uuid }),
      });
      await rm(mergeRequestStatusPath(key, existing), { force: true });
      return true;
    },
    () => false,
  );
}

/**
 * Rewrite the status of the request `existing` names from its current state under the lock, so a
 * marker another run recorded since (such as `syncMergeSent`) is never replaced by a stale
 * snapshot. Skipped when the request was replaced or retired, or the lock stayed busy: the status
 * file only caches what the next status read reports again. `update` returns null to skip, for an
 * observation that a newer one already recorded superseded. False means the lock stayed busy, so
 * nothing was decided.
 */
export async function updateMergeRequestStatusLocked(
  key: Key,
  existing: MergeRequestRecord,
  update: (current: MergeRequestRecord) => MergeRequestRecord | null,
): Promise<boolean> {
  return withMergeRequestLock(
    key,
    async () => {
      const current = await readMergeRequest(key);
      if (!current || mergeRequestGeneration(current) !== mergeRequestGeneration(existing))
        return true;
      const next = update(current);
      if (next) await writeMergeRequestStatus(key, next);
      return true;
    },
    () => false,
  );
}
