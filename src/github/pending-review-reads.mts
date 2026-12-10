import { graphql, type RepoInfo } from "./client.mts";
import { rest } from "./http.mts";
import { dropNullNodes } from "./null-nodes.mts";
import { readRestPages, restRepoPath } from "./rest-reader-core.mts";

/**
 * The caller's pending reviews on a PR, and the call that submits one. A pending review is
 * visible only to its author, so every read here runs on the caller's own token: the GraphQL
 * queries select `viewer`, which keeps them off a GitHub App, and the REST reads ask for the user
 * token.
 */
export interface PendingReview {
  /** GraphQL node ID on the GraphQL transport; the REST review ID on REST. */
  id: string;
  /** The review's own summary, then each inline comment. */
  bodies: string[];
  /** Each inline comment's GraphQL node ID, in the order of `bodies` after the summary. */
  commentIds: string[];
  /** GraphQL only: when the review and its earliest comment were created (same second if a reply made it). */
  createdAt?: string;
  firstCommentAt?: string;
}

const PAGE = 100;

const PENDING_QUERY = `query PendingReviews($owner: String!, $repo: String!, $pr: Int!) {
  viewer { login }
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $pr) {
      reviews(states: PENDING, first: ${PAGE}) {
        pageInfo { hasNextPage }
        nodes {
          id body createdAt
          comments(first: ${PAGE}) { pageInfo { hasNextPage endCursor } nodes { id body createdAt } }
        }
      }
    }
  }
}`;

const MORE_COMMENTS_QUERY = `query PendingReviewComments($id: ID!, $cursor: String) {
  viewer { login }
  node(id: $id) {
    ... on PullRequestReview {
      comments(first: ${PAGE}, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { id body createdAt }
      }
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
  nodes: Array<{ id: string; body: string; createdAt: string }>;
}

interface PendingResponse {
  repository: {
    pullRequest: {
      reviews: {
        pageInfo: { hasNextPage: boolean };
        nodes: Array<{ id: string; body: string; createdAt: string; comments: CommentPage }>;
      };
    } | null;
  } | null;
}

function incomplete(detail: string): never {
  throw new Error(`Cannot read this login's pending reviews completely: ${detail}`);
}

export async function readGraphqlPending(repo: RepoInfo, pr: number): Promise<PendingReview[]> {
  const { data } = await graphql<PendingResponse>(PENDING_QUERY, {
    owner: repo.owner,
    repo: repo.name,
    pr,
  });
  // A null review or comment is unknown, never absent: publishing could hide a person's text.
  if (dropNullNodes(data)) incomplete("GitHub returned an unreadable review or comment");
  const reviews = data.repository?.pullRequest?.reviews;
  if (!reviews) incomplete("pull request not found");
  if (reviews.pageInfo.hasNextPage) incomplete(`more than ${PAGE} pending reviews`);
  const pending: PendingReview[] = [];
  for (const review of reviews.nodes) {
    const bodies = [review.body, ...review.comments.nodes.map((comment) => comment.body)];
    const commentIds = review.comments.nodes.map((comment) => comment.id);
    const times = review.comments.nodes.map((comment) => comment.createdAt);
    let page = review.comments.pageInfo;
    while (page.hasNextPage) {
      // eslint-disable-next-line no-await-in-loop
      const more = await graphql<{ node: { comments?: CommentPage } | null }>(MORE_COMMENTS_QUERY, {
        id: review.id,
        cursor: page.endCursor,
      });
      if (dropNullNodes(more.data)) incomplete(`unreadable comment in ${review.id}`);
      const comments = more.data.node?.comments;
      if (!comments) incomplete(`comments of ${review.id}`);
      bodies.push(...comments.nodes.map((comment) => comment.body));
      commentIds.push(...comments.nodes.map((comment) => comment.id));
      times.push(...comments.nodes.map((comment) => comment.createdAt));
      page = comments.pageInfo;
    }
    // ISO 8601 UTC timestamps sort as strings.
    const [firstCommentAt] = times.sort();
    pending.push({
      id: review.id,
      bodies,
      commentIds,
      createdAt: review.createdAt,
      ...(firstCommentAt && { firstCommentAt }),
    });
  }
  return pending;
}

export async function readRestPending(repo: RepoInfo, pr: number): Promise<PendingReview[]> {
  const base = `${restRepoPath(repo)}/pulls/${pr}/reviews`;
  const reviews = await readRestPages<{ id: number; state: string; body: string | null }>(
    base,
    undefined,
    undefined,
    true,
  );
  const pending: PendingReview[] = [];
  for (const review of reviews.nodes.filter((r) => r.state === "PENDING")) {
    // eslint-disable-next-line no-await-in-loop
    const comments = await readRestPages<{ node_id: string; body: string }>(
      `${base}/${review.id}/comments`,
      undefined,
      undefined,
      true,
    );
    pending.push({
      id: String(review.id),
      bodies: [review.body ?? "", ...comments.nodes.map((c) => c.body)],
      commentIds: comments.nodes.map((c) => c.node_id),
    });
  }
  return pending;
}

export async function submitGraphql(id: string): Promise<void> {
  const { data, errors } = await graphql<{
    submitPullRequestReview: { pullRequestReview: { state: string } | null } | null;
  }>(SUBMIT_MUTATION, { id });
  const state = data.submitPullRequestReview?.pullRequestReview?.state;
  if (!state || state === "PENDING")
    throw new Error(errors?.map((error) => error.message).join("; ") || `${id} stayed pending`);
}

export async function submitRest(repo: RepoInfo, pr: number, id: string): Promise<void> {
  await rest("POST", `${restRepoPath(repo)}/pulls/${pr}/reviews/${id}/events`, {
    event: "COMMENT",
  });
}

const REVIEW_STATES_QUERY = `query PendingReviewStates($ids: [ID!]!) {
  viewer { login }
  nodes(ids: $ids) { ... on PullRequestReview { id state } }
}`;

/**
 * The state of each named review, by ID. A review GitHub no longer has (the author discarded it)
 * is absent: GitHub answers its ID with null beside a NOT_FOUND error, so this read accepts that
 * error and no other. Root `nodes(ids:)` uses null for "not found", so it skips
 * `dropNullNodes`; it selects `viewer` so a pending review stays visible to its author.
 */
export async function readGraphqlReviewStates(ids: string[]): Promise<Map<string, string>> {
  const { data, errors } = await graphql<{
    nodes: Array<{ id?: string; state?: string } | null>;
  } | null>(REVIEW_STATES_QUERY, { ids }, { allowPartialData: true });
  const other = (errors ?? []).filter((error) => error.type !== "NOT_FOUND");
  if (other.length || !data?.nodes)
    throw new Error(
      `Cannot read the state of review ${ids.join(", ")}: ${other.map((e) => e.message).join("; ")}`,
    );
  const states = new Map<string, string>();
  for (const node of data.nodes) if (node?.id && node.state) states.set(node.id, node.state);
  return states;
}

export async function readRestReviewStates(
  repo: RepoInfo,
  pr: number,
): Promise<Map<string, string>> {
  const reviews = await readRestPages<{ id: number; state: string }>(
    `${restRepoPath(repo)}/pulls/${pr}/reviews`,
    undefined,
    undefined,
    true,
  );
  return new Map(reviews.nodes.map((review) => [String(review.id), review.state]));
}
