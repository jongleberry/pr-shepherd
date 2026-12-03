import type { RepoInfo } from "../github/client.mts";
import { GitHubRequestError } from "../github/errors.mts";
import { readRestStackMembership } from "../github/rest-stack-read.mts";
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
 * merge, while the original asynchronous request may still run. Only a confirmed standalone PR
 * lets the refusal retire the record. A stacked or unverifiable PR keeps the record, its UUID, and
 * its sent marker, so no run, including one that read membership earlier, can send another
 * fallback; later runs report the unconfirmed fallback. Either way the refusal itself is rethrown.
 */
export async function keepRefusedFallback(ctx: ResumeContext, statusCode: number) {
  return (await stackedFailure(ctx, statusCode)) !== null;
}

export const stackedSupersede =
  "This PR belongs to a native stack; reconcile the persisted asynchronous merge request before requesting another merge.";

/**
 * Why an unreadable request cannot be replaced, from membership alone: a stacked PR, or one whose
 * membership is unknown, must reconcile the original request. Null means GitHub confirmed the PR
 * is standalone.
 */
export async function supersedeRefusal(pr: number, repo: RepoInfo): Promise<string | null> {
  try {
    return (await readRestStackMembership(pr, repo)) ? stackedSupersede : null;
  } catch (lookup) {
    return `Shepherd could not verify native-stack membership: ${describeLookupFailure(lookup)} Until it can, reconcile the persisted asynchronous merge request before requesting another merge.`;
  }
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
