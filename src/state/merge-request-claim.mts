import { rm } from "./guarded-fs.mts";
import { withMergeRequestLock } from "./merge-request-lock.mts";
import {
  claimMergeRequest,
  mergeRequestStatusPath,
  readMergeRequest,
  replaceFailedMergeRequest,
  writeMergeRequest,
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
): Promise<boolean> {
  return withMergeRequestLock(
    key,
    async () => {
      if (JSON.stringify(await readMergeRequest(key)) !== JSON.stringify(existing)) return false;
      if (!existing) return claimMergeRequest(key, record);
      if (!supersede) return replaceFailedMergeRequest(key, existing, record);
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
