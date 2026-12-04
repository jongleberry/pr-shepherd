import type { RepoInfo } from "../github/client.mts";
import { GitHubRequestError } from "../github/errors.mts";
import { ShepherdError } from "../exit-codes.mts";
import { rateLimitKind } from "../github/rate-limit-kind.mts";
import { readRestStackMembership } from "../github/rest-stack-read.mts";
import { isRestSessionRefusalResponse } from "../github/rest-session-refusal.mts";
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
 * lets the refusal retire the record (null). A stack-specific 405, a stacked PR, or a failed
 * lookup keeps the record, its UUID, and its sent marker, so no run, including one that read
 * membership earlier, can send another fallback; the returned reason says why. Either way the
 * refusal itself is raised.
 */
export async function keepRefusedFallback(
  ctx: ResumeContext,
  refusal: GitHubRequestError,
): Promise<string | null> {
  // GitHub's own stack refusal proves the PR was stacked when the PUT ran, even if it has left
  // the stack before any later membership read.
  if (refusal.status === 405 && /\bstack/i.test(refusal.responseMessage ?? refusal.message))
    return "GitHub refused it because the PR was in a native stack.";
  try {
    return (await readRestStackMembership(ctx.pr, ctx.repo))
      ? "the PR now belongs to a native stack."
      : null;
  } catch (lookup) {
    return `Shepherd could not verify native-stack membership: ${describeLookupFailure(lookup)}`;
  }
}

const stackedSupersede =
  "This PR belongs to a native stack; reconcile the persisted asynchronous merge request before requesting another merge.";

/**
 * Why an unreadable request cannot be replaced, from membership alone: a stacked PR must reconcile
 * the original request. Null means GitHub confirmed the PR is standalone. A lookup that fails
 * still throws, keeping its exit code and cause so batches stop; its message adds the
 * reconciliation step.
 */
export async function supersedeRefusal(pr: number, repo: RepoInfo): Promise<string | null> {
  try {
    return (await readRestStackMembership(pr, repo)) ? stackedSupersede : null;
  } catch (lookup) {
    const message = `Shepherd could not verify native-stack membership, so the persisted asynchronous merge request cannot be replaced: ${describeLookupFailure(lookup)} Until it can, reconcile the persisted request before requesting another merge.`;
    if (lookup instanceof GitHubRequestError)
      throw new GitHubRequestError(message, {
        status: lookup.status,
        ...(lookup.rateLimit && { rateLimit: lookup.rateLimit }),
        ...(lookup.retryAfterSeconds !== undefined && {
          retryAfterSeconds: lookup.retryAfterSeconds,
        }),
        ...(lookup.responseMessage !== undefined && { responseMessage: lookup.responseMessage }),
        ...(lookup.authSource !== undefined && { authSource: lookup.authSource }),
        exitCodeOverride: lookup.exitCode,
        cause: lookup,
      });
    if (lookup instanceof ShepherdError)
      throw new ShepherdError(message, lookup.exitCode, { cause: lookup });
    throw new Error(message, { cause: lookup });
  }
}

/**
 * The stack lookup's own error text, as GitHub or the transport reported it, so callers need no
 * further request to see why. Only a plain access refusal adds where to look.
 */
function describeLookupFailure(error: unknown): string {
  const text = `the stack lookup failed (${error instanceof Error ? error.message : String(error)}).`;
  const accessRefusal =
    error instanceof GitHubRequestError &&
    (error.status === 401 || error.status === 403 || error.status === 404) &&
    rateLimitKind(error) === null &&
    !isRestSessionRefusalResponse(error.status, error.responseMessage ?? error.message);
  return `${text} ${accessRefusal ? "Check REST stack-read access and retry the same command." : "Retry the same command."}`;
}

export const unreadableStatusMessage = (status: number) =>
  `The asynchronous merge status is unavailable (${status}). The PR is not merged; its request outcome is unknown and no duplicate was submitted.`;
