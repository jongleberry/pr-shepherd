import type { RestMergeOptions } from "../github/rest-merge.mts";
import { clearMergeRequestIf } from "../state/merge-request-clear.mts";
import type { MergeRequestRecord } from "../state/merge-request.mts";

/**
 * The retry an unreadable `default` status named (`direct_merge` with a method, same head)
 * supersedes that request; both are SHA-guarded, so a late execution of the old one only makes
 * the new one a refused no-op. Returns the record that still governs the command: null once the
 * superseded request is retired. If another process replaced the record since it was read, that
 * newer record is left alone and returned, so the ordinary option-mismatch rules apply to it.
 */
export async function supersedeUnreadableDefault(
  key: { owner: string; repo: string; pr: number },
  existing: MergeRequestRecord | null,
  options: RestMergeOptions,
): Promise<MergeRequestRecord | null> {
  const supersedes =
    existing?.statusUnreadable &&
    existing.options.mergeAction === "default" &&
    options.mergeAction === "direct_merge" &&
    options.mergeMethod &&
    !options.expectedStack &&
    existing.options.requireSha === options.requireSha;
  return supersedes && (await clearMergeRequestIf(key, existing)) ? null : existing;
}
