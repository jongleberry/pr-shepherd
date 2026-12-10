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
  /** The comment IDs each pending review held when read, by review ID. */
  held: Record<string, string[]>;
  /** The failure that stopped the submits, when one did. */
  error?: unknown;
}

/** GitHub's timestamps have one-second resolution; this allows a second boundary between them. */
const SAME_MOMENT_MS = 1000;

/**
 * pr-shepherd writes no review summary and never starts a review, so a review is its own only
 * when the summary is empty, every comment carries the marker, and, where GitHub says when the
 * review was created (GraphQL), a reply created it: its first comment is no later than the
 * review itself. A review created before any reply joined it was a person's draft, even an
 * empty one. REST omits the review's creation time, so there the marker rule alone decides.
 */
function isShepherds(review: PendingReview): boolean {
  const [summary, ...comments] = review.bodies;
  if (summary?.trim() || !comments.length || !comments.every(hasPrShepherdMarker)) return false;
  if (review.createdAt === undefined) return true;
  if (review.firstCommentAt === undefined) return false;
  return Date.parse(review.firstCommentAt) - Date.parse(review.createdAt) <= SAME_MOMENT_MS;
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

async function publishWith({
  pending,
  states,
  submit,
}: PendingPlan): Promise<PendingReviewOutcome> {
  const held = Object.fromEntries(pending.map((review) => [review.id, review.commentIds]));
  const foreign = pending.filter((review) => !isShepherds(review)).map((review) => review.id);
  const ours = pending.map((review) => review.id).filter((id) => !foreign.includes(id));
  const published: string[] = [];
  for (const id of ours) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await submit(id);
      published.push(id);
    } catch (error) {
      const left = ours.filter((other) => !published.includes(other));
      if (stopsTheRun(error)) return { published, foreign, stuck: left, missing: [], held, error };
      // Another process may have submitted it first; each review's state settles that.
      let now: Map<string, string>;
      try {
        // eslint-disable-next-line no-await-in-loop
        now = await states(left);
      } catch (readError) {
        // A stop met by the re-read outranks the submit's own failure.
        const reported = stopsTheRun(readError) ? readError : error;
        return { published, foreign, stuck: left, missing: [], held, error: reported };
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
        held,
        ...(stuck.length + missing.length > 0 && { error }),
      };
    }
  }
  return { published, foreign, stuck: [], missing: [], held };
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
): Promise<PendingReviewOutcome> {
  // A pending review is visible only to its author: keep its text out of the debug log.
  return withoutLoggedBodies(() => publishPending(repo, pr));
}

async function publishPending(repo: RepoInfo, pr: number): Promise<PendingReviewOutcome> {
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
  return publishWith(plan);
}
