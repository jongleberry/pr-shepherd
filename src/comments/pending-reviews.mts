import { graphql, type RepoInfo } from "../github/client.mts";
import { rest } from "../github/http.mts";
import { readRestPages, restRepoPath } from "../github/rest-reader-core.mts";
import { githubOperation } from "../github/transport.mts";
import { hasPrShepherdMarker } from "./marker.mts";

/**
 * GitHub files every inline reply under a review. A reply that names no review joins the
 * caller's pending review when one exists, and is then visible only to the caller. Concurrent
 * replies from one login can leave such a pending review behind (issue 943), after which every
 * later reply joins it. A pending review is visible only to its author, so every read here runs
 * on the caller's own token: the GraphQL queries select `viewer`, which keeps them off a GitHub
 * App, and the REST reads ask for the user token.
 */
interface PendingReview {
  /** GraphQL node ID on the GraphQL transport; the REST review ID on REST. */
  id: string;
  bodies: string[];
}

export interface PendingReviewOutcome {
  /** Pending reviews holding only pr-shepherd replies, now submitted as comments. */
  published: string[];
  /** Pending reviews that are empty or hold a comment pr-shepherd did not write: a person's draft. */
  foreign: string[];
}

const PAGE = 100;

const PENDING_QUERY = `query PendingReviews($owner: String!, $repo: String!, $pr: Int!) {
  viewer { login }
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $pr) {
      reviews(states: PENDING, first: ${PAGE}) {
        pageInfo { hasNextPage }
        nodes { id comments(first: ${PAGE}) { pageInfo { hasNextPage endCursor } nodes { body } } }
      }
    }
  }
}`;

const MORE_COMMENTS_QUERY = `query PendingReviewComments($id: ID!, $cursor: String) {
  viewer { login }
  node(id: $id) {
    ... on PullRequestReview {
      comments(first: ${PAGE}, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { body } }
    }
  }
}`;

const SUBMIT_MUTATION = `mutation SubmitPendingReview($id: ID!) {
  submitPullRequestReview(input: { pullRequestReviewId: $id, event: COMMENT }) {
    pullRequestReview { state }
  }
}`;

interface CommentPage {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: Array<{ body: string }>;
}

interface PendingResponse {
  repository: {
    pullRequest: {
      reviews: {
        pageInfo: { hasNextPage: boolean };
        nodes: Array<{ id: string; comments: CommentPage }>;
      };
    } | null;
  } | null;
}

function incomplete(detail: string): never {
  throw new Error(`Cannot read this login's pending reviews completely: ${detail}`);
}

async function readGraphqlPending(repo: RepoInfo, pr: number): Promise<PendingReview[]> {
  const { data } = await graphql<PendingResponse>(PENDING_QUERY, {
    owner: repo.owner,
    repo: repo.name,
    pr,
  });
  const reviews = data.repository?.pullRequest?.reviews;
  if (!reviews) incomplete("pull request not found");
  if (reviews.pageInfo.hasNextPage) incomplete(`more than ${PAGE} pending reviews`);
  const pending: PendingReview[] = [];
  for (const review of reviews.nodes) {
    const bodies = review.comments.nodes.map((comment) => comment.body);
    let page = review.comments.pageInfo;
    while (page.hasNextPage) {
      // eslint-disable-next-line no-await-in-loop
      const more = await graphql<{ node: { comments?: CommentPage } | null }>(MORE_COMMENTS_QUERY, {
        id: review.id,
        cursor: page.endCursor,
      });
      const comments = more.data.node?.comments;
      if (!comments) incomplete(`comments of ${review.id}`);
      bodies.push(...comments.nodes.map((comment) => comment.body));
      page = comments.pageInfo;
    }
    pending.push({ id: review.id, bodies });
  }
  return pending;
}

async function readRestPending(repo: RepoInfo, pr: number): Promise<PendingReview[]> {
  const base = `${restRepoPath(repo)}/pulls/${pr}/reviews`;
  const reviews = await readRestPages<{ id: number; state: string }>(
    base,
    undefined,
    undefined,
    true,
  );
  const pending: PendingReview[] = [];
  for (const review of reviews.nodes.filter((r) => r.state === "PENDING")) {
    // eslint-disable-next-line no-await-in-loop
    const comments = await readRestPages<{ body: string }>(
      `${base}/${review.id}/comments`,
      undefined,
      undefined,
      true,
    );
    pending.push({ id: String(review.id), bodies: comments.nodes.map((c) => c.body) });
  }
  return pending;
}

function readPending(repo: RepoInfo, pr: number): Promise<PendingReview[]> {
  return githubOperation(
    "PendingReviews",
    () => readGraphqlPending(repo, pr),
    () => readRestPending(repo, pr),
  );
}

function submitAsComment(repo: RepoInfo, pr: number, id: string): Promise<void> {
  return githubOperation(
    "SubmitPendingReview",
    async () => {
      const { data, errors } = await graphql<{
        submitPullRequestReview: { pullRequestReview: { state: string } | null } | null;
      }>(SUBMIT_MUTATION, { id });
      const state = data.submitPullRequestReview?.pullRequestReview?.state;
      if (!state || state === "PENDING")
        throw new Error(errors?.map((error) => error.message).join("; ") || `${id} stayed pending`);
    },
    async () => {
      await rest("POST", `${restRepoPath(repo)}/pulls/${pr}/reviews/${id}/events`, {
        event: "COMMENT",
      });
    },
    { mutation: true },
  );
}

/**
 * Submits, as comments, the caller's pending reviews on the PR that hold only pr-shepherd
 * replies, and names any other pending review. A submit that fails is settled by a re-read: a
 * review another process already submitted is no longer pending, and one still pending is an
 * error the caller reports.
 */
export async function publishShepherdPendingReviews(
  repo: RepoInfo,
  pr: number,
): Promise<PendingReviewOutcome> {
  const pending = await readPending(repo, pr);
  // pr-shepherd never leaves an empty pending review, so one with no comment is a person's draft.
  const foreign = pending
    .filter((review) => !review.bodies.length || !review.bodies.every(hasPrShepherdMarker))
    .map((review) => review.id);
  const ours = pending.map((review) => review.id).filter((id) => !foreign.includes(id));
  let failed = false;
  for (const id of ours) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await submitAsComment(repo, pr, id);
    } catch {
      failed = true;
    }
  }
  if (!failed) return { published: ours, foreign };
  const still = new Set((await readPending(repo, pr)).map((review) => review.id));
  const stuck = ours.filter((id) => still.has(id));
  if (stuck.length) throw new Error(`Could not submit pending review ${stuck.join(", ")}`);
  return { published: ours, foreign };
}
