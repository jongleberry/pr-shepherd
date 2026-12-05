import type { RestMergeResponse } from "../github/rest-merge.mts";
import { rm } from "./guarded-fs.mts";
import { withMergeRequestLock } from "./merge-request-lock.mts";
import {
  mergeRequestGeneration,
  mergeRequestPath,
  mergeRequestStatusPath,
  readMergeRequest,
  writeMergeRequest,
  type MergeRequestRecord,
} from "./merge-request.mts";

type Key = { owner: string; repo: string; pr: number };

/**
 * Retire a request only while the path still holds the generation the caller owns, under the
 * merge-request lock, so a successor claimed since is never removed and the path is never vacant
 * while it is checked. The status file goes first: a later request of the same generation (same
 * options, same second) must not inherit its markers, and an interruption between the two removals
 * leaves the main record, whose rerun stays SHA-guarded. Returns false when the record changed or
 * the lock stayed busy; the record is then left in place.
 */
export async function clearMergeRequestIf(
  key: Key,
  expected: MergeRequestRecord,
): Promise<boolean> {
  return withMergeRequestLock(
    key,
    async () => {
      const current = await readMergeRequest(key).catch(() => null);
      if (!current || mergeRequestGeneration(current) !== mergeRequestGeneration(expected))
        return false;
      await rm(mergeRequestStatusPath(key, expected), { force: true });
      await rm(mergeRequestPath(key), { force: true });
      return true;
    },
    () => false,
  );
}

/**
 * Record a definite failed answer on the request, only while the path still holds the generation
 * the caller owns, under the merge-request lock, so a successor is never overwritten. The failed
 * response lets the replace-failed path retire it for a changed head or option. Returns false when
 * nothing was recorded (a successor, a missing or unreadable record, or the lock stayed busy).
 */
export async function recordFailedResponseIf(
  key: Key,
  expected: MergeRequestRecord,
  details: RestMergeResponse["details"],
): Promise<boolean> {
  return withMergeRequestLock(
    key,
    async () => {
      const current = await readMergeRequest(key).catch(() => null);
      if (!current || mergeRequestGeneration(current) !== mergeRequestGeneration(expected))
        return false;
      await writeMergeRequest(key, { ...current, response: { status: "failed", details } });
      return true;
    },
    () => false,
  );
}
