import { EXIT, ShepherdError } from "../exit-codes.mts";
import type { ReviewThread } from "../types.mts";
import type { ShownComment, ShownItem, ShownThread } from "../types/show.mts";
import { mapAuthorType } from "./batch-parser-helpers.mts";
import type { RawThread, RawThreadComment } from "./batch-raw-types.mts";
import { graphql, type RepoInfo } from "./client.mts";
import { GitHubRequestError, type GitHubGraphQlError } from "./errors.mts";
import { REVIEW_ITEMS_QUERY } from "./queries.mts";
import { restCommentAuthorFields } from "./rest-comment-authorship.mts";
import { readRestFeedback, type RestComment } from "./rest-feedback-read.mts";
import { resolveGraphqlThreadId, resolveRestThreadRoot, restThreadId } from "./rest-identities.mts";
import { hydrateThreadCommentPages } from "./thread-comments.mts";
import { getGithubTransportMode, githubOperation } from "./transport.mts";

type RawBody = Pick<
  RawThreadComment,
  "id" | "isMinimized" | "url" | "authorAssociation" | "viewerDidAuthor" | "author" | "body"
>;
type OnPull = { pullRequest: { id: string } | null };
type RawItem =
  | (RawThread & OnPull & { __typename: "PullRequestReviewThread" })
  | (RawBody & OnPull & { __typename: "PullRequestReview"; state: string })
  | (RawBody & OnPull & { __typename: "IssueComment" | "PullRequestReviewComment" });

interface RawReviewItemsResponse {
  repository: { pullRequest: { id: string } | null } | null;
  /** A node of any other type selects no `id`. */
  nodes: (RawItem | { __typename: "Other"; id?: undefined } | null)[];
}

/** `nodes(ids:)` answers an ID it cannot resolve with null plus this error; that is "not found". */
function isUnknownId(error: GitHubGraphQlError): boolean {
  return (
    error.type === "NOT_FOUND" &&
    Array.isArray(error.path) &&
    error.path.length === 2 &&
    error.path[0] === "nodes"
  );
}

function shownBody(raw: RawBody): Omit<ShownComment, "type"> {
  return {
    id: raw.id,
    author: raw.author?.login ?? "unknown",
    authorType: mapAuthorType(raw.author?.__typename, raw.author?.login),
    ...(raw.authorAssociation !== undefined && { authorAssociation: raw.authorAssociation }),
    ...(raw.viewerDidAuthor === true && { viewerDidAuthor: true as const }),
    ...(raw.isMinimized === true && { isMinimized: true as const }),
    url: raw.url,
    body: raw.body,
  };
}

function shownThread(
  id: string,
  thread: Pick<ReviewThread, "isResolved" | "isOutdated" | "path" | "line" | "startLine">,
  comments: ShownThread["comments"],
): ShownThread {
  return {
    type: "thread",
    id,
    ...(thread.isResolved !== undefined && { isResolved: thread.isResolved }),
    ...(thread.isOutdated === true && { isOutdated: true as const }),
    path: thread.path,
    line: thread.line,
    startLine: thread.startLine,
    url: comments[0]?.url ?? "",
    comments,
  };
}

async function graphqlThread(id: string, raw: RawThread): Promise<ShownThread> {
  // A null comment is unreadable, not absent: a partial transcript must not pass for the whole.
  const unreadable = (raw.comments.nodes as unknown[]).includes(null);
  const thread = unreadable ? undefined : (await hydrateThreadCommentPages([raw])).threads[0];
  if (!thread) {
    throw new ShepherdError(
      `GitHub returned an unreadable comment in thread ${id}; run the command again.`,
      EXIT.TEMPFAIL,
    );
  }
  const root = thread.comments.nodes[0];
  return shownThread(
    id,
    {
      isResolved: thread.isResolved,
      isOutdated: thread.isOutdated,
      path: thread.path ?? root?.path ?? null,
      line: thread.line ?? root?.line ?? null,
      startLine: thread.startLine ?? root?.startLine ?? null,
    },
    thread.comments.nodes.map(shownBody),
  );
}

/** Auto mode reads a `rest-thread-N` that has no recorded GraphQL ID over REST, and the rest here. */
async function fetchAutoReviewItems(
  pr: number,
  repo: RepoInfo,
  ids: readonly string[],
): Promise<(ShownItem | null)[]> {
  if (getGithubTransportMode() !== "auto") return fetchGraphqlReviewItems(pr, repo, ids);
  const hasNodeId = await Promise.all(
    ids.map((id) =>
      resolveGraphqlThreadId(id).then(
        () => true,
        () => false,
      ),
    ),
  );
  const nodeIds = ids.filter((_, index) => hasNodeId[index]);
  const restIds = ids.filter((_, index) => !hasNodeId[index]);
  const [nodeItems, restItems] = await Promise.all([
    nodeIds.length > 0 ? fetchGraphqlReviewItems(pr, repo, nodeIds) : [],
    restIds.length > 0 ? fetchRestReviewItems(pr, repo, restIds) : [],
  ]);
  return hasNodeId.map((viaGraphql) => (viaGraphql ? nodeItems : restItems).shift() ?? null);
}

async function fetchGraphqlReviewItems(
  pr: number,
  repo: RepoInfo,
  ids: readonly string[],
): Promise<(ShownItem | null)[]> {
  const nodeIds = await Promise.all(ids.map(resolveGraphqlThreadId));
  const { data, errors } = await graphql<RawReviewItemsResponse>(
    REVIEW_ITEMS_QUERY,
    { owner: repo.owner, repo: repo.name, pr, ids: nodeIds },
    { allowPartialData: true },
  );
  const fatal = errors?.filter((error) => !isUnknownId(error)) ?? [];
  if (fatal.length > 0) {
    throw new GitHubRequestError(
      `GitHub GraphQL error: ${fatal.map((error) => error.message).join("; ")}`,
      { status: 200, graphqlErrors: fatal },
    );
  }
  const pull = data.repository?.pullRequest;
  if (!pull) throw new ShepherdError(`PR #${pr} not found`, EXIT.UNAVAILABLE);
  return Promise.all(
    ids.map(async (id, index): Promise<ShownItem | null> => {
      const raw = data.nodes[index];
      if (!raw?.id || raw.pullRequest?.id !== pull.id) return null;
      switch (raw.__typename) {
        case "PullRequestReviewThread":
          return graphqlThread(id, raw);
        case "PullRequestReview":
          return { type: "review", state: raw.state, ...shownBody(raw) };
        default:
          return { type: "comment", ...shownBody(raw) };
      }
    }),
  );
}

async function fetchRestReviewItems(
  pr: number,
  repo: RepoInfo,
  ids: readonly string[],
): Promise<(ShownItem | null)[]> {
  const feedback = await readRestFeedback(pr, repo);
  const restBody = (raw: RestComment): Omit<ShownComment, "type"> => ({
    id: raw.node_id,
    ...restCommentAuthorFields(raw),
    url: raw.html_url,
    body: raw.body ?? "",
  });
  return Promise.all(
    ids.map(async (id): Promise<ShownItem | null> => {
      const review = feedback.reviews.find((candidate) => candidate.node_id === id);
      if (review) return { type: "review", state: review.state, ...restBody(review) };
      const comment = [...feedback.issue, ...feedback.inline].find((c) => c.node_id === id);
      if (comment) return { type: "comment", ...restBody(comment) };
      let threadId: string;
      try {
        threadId = restThreadId(await resolveRestThreadRoot(repo, pr, id));
      } catch {
        return null; // No recorded identity ties this ID to a thread on this PR.
      }
      const thread = feedback.threads.find((candidate) => candidate.id === threadId);
      if (!thread) return null;
      const comments = (thread.comments ?? []).map((c) => ({
        id: c.id,
        author: c.author,
        authorType: c.authorType,
        ...(c.authorAssociation !== undefined && { authorAssociation: c.authorAssociation }),
        ...(c.viewerDidAuthor === true && { viewerDidAuthor: true as const }),
        url: c.url,
        body: c.body,
      }));
      return shownThread(id, thread, comments);
    }),
  );
}

/** Read review items by ID, in `ids` order; null for an ID that names none on this PR. */
export function fetchReviewItems(
  pr: number,
  repo: RepoInfo,
  ids: readonly string[],
): Promise<(ShownItem | null)[]> {
  return githubOperation(
    "ReviewItems",
    () => fetchAutoReviewItems(pr, repo, ids),
    () => fetchRestReviewItems(pr, repo, ids),
  );
}
