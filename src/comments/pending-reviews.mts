import type { RepoInfo } from "../github/client.mts";
import {
  readGraphqlPending,
  readGraphqlReviewStates,
  readRestPending,
  readRestReviewStates,
  submitGraphql,
  submitRest,
  type PendingReview,
} from "../github/pending-review-reads.mts";
import { isRestSessionRefusal } from "../github/rest-session-refusal.mts";
import { githubOperation } from "../github/transport.mts";
import { withoutLoggedBodies } from "../log/session.mts";
import { hasPrShepherdMarker } from "./marker.mts";
import { rateLimitFromError } from "./rate-limit.mts";

/**
 * GitHub files every inline reply under a review. A GraphQL reply that names no review joins the
 * caller's pending review when one exists, and is then visible only to the caller. Concurrent
 * replies from one login can leave such a pending review behind (issue 943), after which every
 * later reply joins it.
 */
export interface PendingReviewOutcome {
  /** Pending reviews holding only pr-shepherd replies, now submitted as comments. */
  published: string[];
  /** Pending reviews that are empty or hold text pr-shepherd did not write: a person's draft. */
  foreign: string[];
  /** pr-shepherd's pending reviews that are still pending, or unverified, after a failed submit. */
  stuck: string[];
  /** pr-shepherd's pending reviews that are gone after a failed submit: discarded, replies deleted. */
  missing: string[];
  /** The failure that stopped the submits, when one did. */
  error?: unknown;
}

/**
 * pr-shepherd writes no review summary and never leaves an empty pending review, so a review is
 * its own only when the summary is empty, every comment carries the marker, and at least one
 * comment predates this run. A review holding only replies `written` in this run was a person's
 * empty draft before they joined it.
 */
function isShepherds(review: PendingReview, written: ReadonlySet<string>): boolean {
  const [summary, ...comments] = review.bodies;
  return (
    !summary?.trim() &&
    comments.every(hasPrShepherdMarker) &&
    review.commentIds.some((id) => !written.has(id))
  );
}

/** A failure that must stop the run, not just this review: a quota stop or a session refusal. */
function stopsTheRun(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return isRestSessionRefusal(error) || rateLimitFromError(error, message) !== null;
}

/** One transport's state read and submit, with the pending reviews its first read found. */
interface PendingPlan {
  pending: PendingReview[];
  states: (ids: string[]) => Promise<Map<string, string>>;
  submit: (id: string) => Promise<void>;
}

async function publishWith(
  { pending, states, submit }: PendingPlan,
  written: ReadonlySet<string>,
): Promise<PendingReviewOutcome> {
  const foreign = pending
    .filter((review) => !isShepherds(review, written))
    .map((review) => review.id);
  const ours = pending.map((review) => review.id).filter((id) => !foreign.includes(id));
  const published: string[] = [];
  for (const id of ours) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await submit(id);
      published.push(id);
    } catch (error) {
      const left = ours.filter((other) => !published.includes(other));
      if (stopsTheRun(error)) return { published, foreign, stuck: left, missing: [], error };
      // Another process may have submitted it first; each review's state settles that.
      let now: Map<string, string>;
      try {
        // eslint-disable-next-line no-await-in-loop
        now = await states(left);
      } catch {
        return { published, foreign, stuck: left, missing: [], error };
      }
      const stuck = left.filter((other) => now.get(other) === "PENDING");
      const missing = left.filter((other) => !now.has(other));
      return {
        published: [
          ...published,
          ...left.filter((other) => now.has(other) && !stuck.includes(other)),
        ],
        foreign,
        stuck,
        missing,
        ...(stuck.length + missing.length > 0 && { error }),
      };
    }
  }
  return { published, foreign, stuck: [], missing: [] };
}

/**
 * Submits, as comments, the caller's pending reviews on the PR that hold only pr-shepherd
 * replies, and names any other pending review. The first read is an ordinary read, so it may
 * fall back to REST; the submits and any re-read then stay on the transport it used, so review
 * IDs never mix GraphQL node IDs with REST numbers. The submits stop at the first failure; the
 * outcome keeps the reviews already published.
 */
export function publishShepherdPendingReviews(
  repo: RepoInfo,
  pr: number,
  written: readonly string[] = [],
): Promise<PendingReviewOutcome> {
  // A pending review is visible only to its author: keep its text out of the debug log.
  return withoutLoggedBodies(() => publishPending(repo, pr, new Set(written)));
}

async function publishPending(
  repo: RepoInfo,
  pr: number,
  written: ReadonlySet<string>,
): Promise<PendingReviewOutcome> {
  const plan = await githubOperation<PendingPlan>(
    "ReadPendingReviews",
    async () => ({
      pending: await readGraphqlPending(repo, pr),
      states: readGraphqlReviewStates,
      submit: submitGraphql,
    }),
    async () => ({
      pending: await readRestPending(repo, pr),
      states: () => readRestReviewStates(repo, pr),
      submit: (id) => submitRest(repo, pr, id),
    }),
  );
  return publishWith(plan, written);
}
