import type { RestMergeOptions } from "../github/rest-merge.mts";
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
    existing.options.mergeAction === "default" &&
    options.mergeAction === "direct_merge" &&
    options.mergeMethod &&
    !options.expectedStack &&
    existing.options.requireSha === options.requireSha,
  );
}
