import type { RepoInfo } from "../github/client.mts";
import { GitHubRequestError } from "../github/errors.mts";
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
 * lets the refusal retire the record. A stacked or unverifiable PR keeps the record, its UUID, and
 * its sent marker, so no run, including one that read membership earlier, can send another
 * fallback; later runs report the unconfirmed fallback. Either way the refusal itself is rethrown.
 */
export async function keepRefusedFallback(ctx: ResumeContext, statusCode: number) {
  return (await stackedFailure(ctx, statusCode)) !== null;
}

const stackedSupersede =
  "This PR belongs to a native stack; reconcile the persisted asynchronous merge request before requesting another merge.";

/**
 * Why an unreadable request cannot be replaced, from membership alone: a stacked PR must reconcile
 * the original request. Null means GitHub confirmed the PR is standalone. A lookup that fails
 * still throws, with its own exit code, so batches stop; its message adds the reconciliation step.
 */
export async function supersedeRefusal(pr: number, repo: RepoInfo): Promise<string | null> {
  try {
    return (await readRestStackMembership(pr, repo)) ? stackedSupersede : null;
  } catch (lookup) {
    if (!(lookup instanceof GitHubRequestError)) throw lookup;
    throw new GitHubRequestError(
      `${lookup.message} Shepherd could not verify native-stack membership, so the persisted asynchronous merge request cannot be replaced: ${describeLookupFailure(lookup)} Until it can, reconcile the persisted request before requesting another merge.`,
      {
        status: lookup.status,
        ...(lookup.rateLimit && { rateLimit: lookup.rateLimit }),
        ...(lookup.retryAfterSeconds !== undefined && {
          retryAfterSeconds: lookup.retryAfterSeconds,
        }),
        ...(lookup.responseMessage !== undefined && { responseMessage: lookup.responseMessage }),
        ...(lookup.authSource !== undefined && { authSource: lookup.authSource }),
        exitCodeOverride: lookup.exitCode,
        cause: lookup,
      },
    );
  }
}

/** The stack lookup's own failure, so callers need no further request to tell its kinds apart. */
function describeLookupFailure(error: unknown): string {
  if (!(error instanceof GitHubRequestError))
    return `the stack lookup failed (${error instanceof Error ? error.message : String(error)}). Retry the same command.`;
  if (error.status < 400) return `${error.message}. Retry the same command.`;
  const throttle = rateLimitKind(error);
  if (throttle) {
    // A primary limit lifts at the quota reset; a secondary one only after GitHub's Retry-After,
    // whatever the primary bucket's reset time says.
    const resetAt = throttle === "primary" ? error.rateLimit?.resetAt : undefined;
    const after =
      error.retryAfterSeconds !== undefined
        ? ` after ${error.retryAfterSeconds}s`
        : resetAt
          ? ` after ${new Date(resetAt * 1000).toISOString()}`
          : throttle === "secondary"
            ? " after backing off for at least a minute"
            : " later";
    return `the stack lookup was rate limited (HTTP ${error.status}, ${throttle} limit). Retry the same command${after}.`;
  }
  // The session proxy, not GitHub, refused the read; its redacted response says how to enable
  // repository access for this session.
  if (isRestSessionRefusalResponse(error.status, error.responseMessage ?? error.message))
    return `the session proxy refused the stack lookup (${error.message}). Enable repository access for this session as the response describes, then retry the same command.`;
  const access = error.status === 401 || error.status === 403 || error.status === 404;
  return `the stack lookup returned HTTP ${error.status}. ${access ? "Check REST stack-read access and retry the same command." : "Retry the same command."}`;
}

export const unreadableStatusMessage = (status: number) =>
  `The asynchronous merge status is unavailable (${status}). The PR is not merged; its request outcome is unknown and no duplicate was submitted.`;
