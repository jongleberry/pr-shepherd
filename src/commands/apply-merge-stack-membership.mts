import { GitHubRequestError } from "../github/errors.mts";
import { readRestStackMembership } from "../github/rest-stack-read.mts";
import { updateMergeRequestStatusLocked } from "../state/merge-request-claim.mts";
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

/**
 * A PR that joined a stack after the last membership check makes GitHub refuse the synchronous
 * merge, while the original asynchronous request may still run. The sent marker stays through the
 * membership read, so no concurrent run can claim another fallback meanwhile. A confirmed
 * standalone PR lets the refusal retire the record (undefined). A stacked or unverifiable PR keeps
 * the record and UUID (a result); the refused PUT cannot land, so its sent marker is dropped then,
 * under the lock. If the lock stays busy, or this run stops mid-read, the marker stays and later
 * runs report the unconfirmed fallback.
 */
export async function retainRefusedFallback(
  ctx: ResumeContext,
  statusCode: number,
  refusal: GitHubRequestError,
): Promise<ApplyMergeResult | undefined> {
  const stacked = await stackedFailure(ctx, statusCode);
  if (!stacked) return undefined;
  const cleared = await updateMergeRequestStatusLocked(ctx.key, ctx.existing, (current) => {
    const { syncMergeSent: _refused, ...retained } = current;
    return retained;
  });
  if (!cleared)
    return ctx.factory.failed(
      `${describeRefusal(refusal)} Another \`apply merge\` run held the merge-request lock, so the request record and its sent marker were kept. The earlier merge-async request may still merge the PR. Rerun Shepherd later and report this to the user. Run \`pr-shepherd admin clean pr ${ctx.pr}\` only after a person has confirmed on GitHub that the earlier request cannot still land.`,
      true,
    );
  return {
    ...stacked,
    details: {
      ...stacked.details,
      message: `${describeRefusal(refusal)} ${stacked.details.message ?? ""}`.trim(),
    },
  };
}

/** The synchronous PUT's own status and GitHub's reason, which a retained UUID would otherwise hide. */
function describeRefusal(refusal: GitHubRequestError): string {
  let reason: unknown;
  try {
    reason = (JSON.parse(refusal.responseMessage ?? "") as { message?: unknown }).message;
  } catch {
    reason = undefined;
  }
  const detail = typeof reason === "string" && reason ? `: ${reason.slice(0, 200)}` : "";
  return `GitHub refused the synchronous fallback (HTTP ${refusal.status}${detail}), so the original request's UUID was kept.`;
}

/** The stack lookup's own failure, so callers need no further request to tell its kinds apart. */
function describeLookupFailure(error: unknown): string {
  if (!(error instanceof GitHubRequestError))
    return `the stack lookup failed (${error instanceof Error ? error.message : String(error)}). Retry the same command.`;
  if (error.status < 400) return `${error.message}. Retry the same command.`;
  const access = error.status === 401 || error.status === 403 || error.status === 404;
  return `the stack lookup returned HTTP ${error.status}. ${access ? "Check REST stack-read access and retry the same command." : "Retry the same command."}`;
}

export const unreadableStatusMessage = (status: number) =>
  `The asynchronous merge status is unavailable (${status}). The PR is not merged; its request outcome is unknown and no duplicate was submitted.`;
