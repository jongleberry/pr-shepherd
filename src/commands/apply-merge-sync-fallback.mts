import type { RestMergeOptions } from "../github/rest-merge.mts";
import {
  mergeRequestGeneration,
  readMergeRequest,
  writeMergeRequestStatus,
} from "../state/merge-request.mts";
import { withMergeRequestLock } from "../state/merge-request-lock.mts";
import { settleSyncMerge } from "./apply-merge-default-route.mts";
import type { ResumeContext } from "./apply-merge-resume.mts";
import type { ApplyMergeResult } from "./apply-merge.mts";
import { keepRefusedFallback, stackedFailure } from "./apply-merge-stack-membership.mts";

export const syncSentMessage = (pr: number) =>
  `The synchronous merge fallback was already sent for this request and its outcome is unconfirmed. The PR is not merged yet, and no duplicate was submitted. A PR that still reads open does not mean the request failed: the earlier request may still merge it. Rerun Shepherd later and report the unconfirmed outcome to the user. Run \`pr-shepherd admin clean pr ${pr} --merge-request\` only after a person has confirmed on GitHub that neither the earlier merge-async request nor the synchronous merge can still land (for example, the head changed or the PR closed), never because the PR merely reads open; it removes only the request record, keeping the READY receipt, so a new one can be submitted.`;

export const noUuidMessage = (pr: number, repo: { owner: string; name: string }) =>
  `The previous merge submission has an unknown outcome and no UUID. The PR is not merged; no duplicate request was submitted. A PR that still reads open does not mean the request failed: the earlier request may still merge it. Rerun Shepherd later and report the unconfirmed outcome to the user. Run \`pr-shepherd admin clean pr ${pr} --merge-request\` from a checkout of ${repo.owner}/${repo.name} (it cleans the current checkout's repository) only after a person has confirmed on GitHub that the earlier request cannot still merge the PR (for example, the head changed or the PR closed), never because the PR merely reads open; it removes only the request record, keeping the READY receipt, so a new one can be submitted.`;

/**
 * Sends the synchronous fallback at most once per request: under the merge-request lock the record
 * must still be the one read, without a sent marker, and the marker is written before the PUT.
 * A concurrent resumer, or a repeat after an unconfirmed answer, then reports `uncertain`.
 */
export async function syncFallback(
  ctx: ResumeContext,
  method: NonNullable<RestMergeOptions["mergeMethod"]>,
  statusCode: number,
  /** Runs once the final membership check confirms the PR is standalone. */
  onStandalone?: () => Promise<void>,
): Promise<ApplyMergeResult> {
  const { repo, pr, key, existing, options, factory } = ctx;
  // The last membership read before the claim, on both routes: the PR can join a stack
  // (`gh stack link`) outside this lock, and GitHub refuses a synchronous merge for a stacked PR.
  const stacked = await stackedFailure(ctx, statusCode);
  if (stacked) return stacked;
  await onStandalone?.();
  const owned = await withMergeRequestLock(
    key,
    async () => {
      const current = await readMergeRequest(key);
      if (!current || mergeRequestGeneration(current) !== mergeRequestGeneration(existing))
        return "changed";
      if (current.syncMergeSent) return "sent";
      // A readable status recorded since this run's refused read is newer than that refusal.
      if (current.statusRevision !== existing.statusRevision) return "readable";
      // The sent fallback owns this request now, so the unreadable marker no longer invites a
      // `direct_merge` retry to supersede it.
      const { statusUnreadable: _routed, ...sending } = current;
      await writeMergeRequestStatus(key, { ...sending, syncMergeSent: true });
      return "owned";
    },
    () => "changed" as const,
  );
  if (owned === "sent") return factory.failed(syncSentMessage(pr), true);
  if (owned === "readable")
    return factory.failed(
      "Another `apply merge` run read this request's status after this run's status read was refused, so no synchronous fallback was sent. Rerun this command to resume the request.",
      true,
    );
  if (owned === "changed")
    return factory.failed(
      "Another merge request is already being submitted; resume this command after its outcome is recorded.",
      true,
    );
  return settleSyncMerge({
    repo,
    pr,
    key,
    record: existing,
    method,
    options,
    factory,
    suffix: "(merged synchronously: the asynchronous status was unreadable)",
    route: "sync-fallback",
    keepOnRefusal: (refusal) => keepRefusedFallback(ctx, refusal),
  });
}
