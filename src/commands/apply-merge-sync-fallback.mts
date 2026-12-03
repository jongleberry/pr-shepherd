import { GitHubRequestError } from "../github/errors.mts";
import { readRestStackMembership } from "../github/rest-stack-read.mts";
import type { RestMergeOptions } from "../github/rest-merge.mts";
import {
  mergeRequestGeneration,
  readMergeRequest,
  writeMergeRequestStatus,
} from "../state/merge-request.mts";
import { withMergeRequestLock } from "../state/merge-request-lock.mts";
import { updateMergeRequestStatusLocked } from "../state/merge-request-claim.mts";
import { settleSyncMerge } from "./apply-merge-default-route.mts";
import type { ResumeContext } from "./apply-merge-resume.mts";
import type { ApplyMergeResult } from "./apply-merge.mts";

/**
 * The failure to report when the PR belongs to a native stack, or when its membership cannot be
 * read: either way no synchronous fallback is safe, so the original UUID stays on record. Null
 * means GitHub confirmed the PR is standalone.
 */
export async function stackedFailure(
  ctx: ResumeContext,
  statusCode: number,
): Promise<ApplyMergeResult | null> {
  try {
    if (!(await readRestStackMembership(ctx.pr, ctx.repo))) return null;
    return ctx.factory.failed(unreadableStatusMessage(statusCode), true);
  } catch (lookup) {
    return ctx.factory.failed(
      `${unreadableStatusMessage(statusCode)} Shepherd could not verify native-stack membership: ${describeLookupFailure(lookup)}`,
      true,
    );
  }
}

/** The stack lookup's own failure, so callers need no further request to tell its kinds apart. */
function describeLookupFailure(error: unknown): string {
  if (!(error instanceof GitHubRequestError))
    return `the stack lookup failed (${error instanceof Error ? error.name : "unknown error"}). Retry the same command.`;
  if (error.status < 400) return `${error.message}. Retry the same command.`;
  const access = error.status === 401 || error.status === 403 || error.status === 404;
  return `the stack lookup returned HTTP ${error.status}. ${access ? "Check REST stack-read access and retry the same command." : "Retry the same command."}`;
}

export const unreadableStatusMessage = (status: number) =>
  `The asynchronous merge status is unavailable (${status}). The PR is not merged; its request outcome is unknown and no duplicate was submitted.`;

export const syncSentMessage = (pr: number) =>
  `The synchronous merge fallback was already sent for this request and its outcome is unconfirmed. The PR is not merged yet, and no duplicate was submitted. A PR that still reads open does not mean the request failed: the earlier request may still merge it. Rerun Shepherd later and report the unconfirmed outcome to the user. Run \`pr-shepherd admin clean pr ${pr}\` only after a person has confirmed on GitHub that neither the earlier merge-async request nor the synchronous merge can still land (for example, the head changed or the PR closed), never because the PR merely reads open; it removes the request record so a new one can be submitted.`;

/**
 * Sends the synchronous fallback at most once per request: under the merge-request lock the record
 * must still be the one read, without a sent marker, and the marker is written before the PUT.
 * A concurrent resumer, or a repeat after an unconfirmed answer, then reports `uncertain`.
 */
export async function syncFallback(
  ctx: ResumeContext,
  method: NonNullable<RestMergeOptions["mergeMethod"]>,
  statusCode: number,
): Promise<ApplyMergeResult> {
  const { repo, pr, key, existing, options, factory } = ctx;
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
    // A PR that joined a stack after the last membership check makes GitHub refuse the
    // synchronous merge, while the original asynchronous request may still run. Keep its UUID,
    // and drop the sent marker, since the refused PUT cannot land.
    retainOnRefusal: async () => {
      const stacked = await stackedFailure(ctx, statusCode);
      if (!stacked) return undefined;
      await updateMergeRequestStatusLocked(key, existing, (current) => {
        const { syncMergeSent: _refused, ...retained } = current;
        return retained;
      });
      return stacked;
    },
  });
}
