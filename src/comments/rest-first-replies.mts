import type { RepoInfo } from "../github/client.mts";
import { resolveRestThreadRoot } from "../github/rest-identities.mts";
import { readReplyRecoveryEvidence } from "../github/reply-recovery-read.mts";
import { applyRestReviewChunk } from "./rest-review-mutations.mts";
import { rateLimitFromGraphQlResult } from "./rate-limit.mts";
import type { ResolveResult } from "./resolve.mts";

export interface RestFirstReplies {
  /** Threads REST cannot address (no recorded root comment): their replies go through GraphQL. */
  graphqlIds: string[];
  /** The batch must stop: the rest of the chunk is not sent. */
  stopped: boolean;
}

/**
 * Issue 967: GitHub's REST reply endpoint publishes every reply in its own submitted review, even
 * when many arrive at once, and refuses a reply while this login holds a pending review. Replies
 * that name no review through GraphQL's `addPullRequestReviewThreadReply` can instead leave
 * reviews pending when they reach GitHub at the same time, or join this login's pending review.
 * So on the GraphQL transport too, replies go through REST first. A thread REST cannot address
 * falls back to the GraphQL reply; any other REST failure stops the batch, because a GraphQL retry
 * would either duplicate a reply that may have landed or put it in a pending review.
 */
export async function sendRepliesThroughRest(
  context: { repo: RepoInfo; pr: number },
  replyIds: string[],
  message: string,
  result: ResolveResult,
  refused: string[],
  moreAfter: boolean,
): Promise<RestFirstReplies> {
  const addressable = (ids: string[]) =>
    Promise.all(
      ids.map((id) =>
        resolveRestThreadRoot(context.repo, context.pr, id).then(
          () => true,
          () => false,
        ),
      ),
    );
  const known = await addressable(replyIds);
  const unknown = replyIds.filter((_, index) => !known[index]);
  // The evidence read records each thread's root comment, which the REST reply is addressed to.
  if (unknown.length)
    await readReplyRecoveryEvidence(context.repo, context.pr, unknown).catch(() => undefined);
  const found = unknown.length ? await addressable(unknown) : [];
  const graphqlIds = unknown.filter((_, index) => !found[index]);
  const restIds = replyIds.filter((id) => !graphqlIds.includes(id));
  if (!restIds.length) return { graphqlIds, stopped: false };

  const response = await applyRestReviewChunk({
    ...context,
    replyIds: restIds,
    resolveIds: [],
    minimizeIds: [],
    dismissIds: [],
    message,
  });
  // A spent quota is reported without a path: it is a rate-limit stop only while work is left,
  // later in the batch, among these replies, or among the GraphQL fallback replies. So only the
  // replies' own errors can name one.
  const messages = response.errors
    .filter((error) => error.path.length > 0)
    .map((error) => error.message);
  const unsent: string[] = [];
  restIds.forEach((id, index) => {
    const alias = `p${index}`;
    if (response.data[alias]) result.repliedThreads.push(id);
    else unsent.push(id);
    const failure = response.errors.find((error) => error.path.includes(alias));
    if (failure) result.errors.push(`${id}: ${failure.message}`);
  });
  // A denial is a one-look skip; any other reply that did not go out withholds the chunk's
  // resolves, which could otherwise hide it.
  const denied = new Set(response.deniedIds);
  const failed = unsent.some((id) => !denied.has(id));
  if (response.deniedIds?.length) (result.deniedIds ??= []).push(...response.deniedIds);
  if (response.pendingReviewRefused?.length) refused.push(...response.pendingReviewRefused);
  if (response.sessionRefusal) {
    result.sessionRefusal = response.sessionRefusal;
    return { graphqlIds, stopped: true };
  }
  const rateLimit = rateLimitFromGraphQlResult(messages, {
    rateLimit: response.rateLimit,
    retryAfterSeconds: response.retryAfterSeconds,
    stopOnZeroRemaining: moreAfter || failed || graphqlIds.length > 0,
  });
  if (rateLimit) {
    result.errors.push(`rate limit: ${rateLimit.message}`);
    result.rateLimit = rateLimit;
    return { graphqlIds, stopped: true };
  }
  return { graphqlIds, stopped: response.restStopped === true || failed };
}
