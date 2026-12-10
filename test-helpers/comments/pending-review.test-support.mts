import { wire, serve, repo } from "../github/rest-read.test-support.mts";
import { runWithGithubTransport } from "../../src/github/transport.mts";
import { addPrShepherdMarker } from "../../src/comments/marker.mts";
import { applyResolveOptions } from "../../src/comments/resolve.mts";

// Issue 943: concurrent replies from one login left pending reviews behind, and every later
// reply joined one, unpublished, while apply review reported success.
export const message = "Fixed in the current head";
export const ours = addPrShepherdMarker("An earlier reply");

/**
 * A pending review: its inline comment bodies, a summary when a person wrote one, and `later`
 * comments GitHub serves on a second page. `joined` adds this run's replies by index (`PRRC_pN`).
 * A reply created the review, in the same second as its first comment, unless a person `drafted`
 * it earlier.
 */
type PendingReview = {
  id: string;
  bodies: string[];
  summary?: string;
  later?: string[];
  joined?: number[];
  drafted?: true;
} | null;

const COMMENTED_AT = "2026-12-10T12:24:52Z";
const DRAFTED_AT = "2026-12-10T12:20:00Z";

const commentsOf = (review: NonNullable<PendingReview>) => [
  ...review.bodies.map((body, index) => ({
    id: `${review.id}_c${index}`,
    body,
    createdAt: COMMENTED_AT,
  })),
  ...(review.joined ?? []).map((index) => ({
    id: `PRRC_p${index}`,
    body: addPrShepherdMarker(message),
    createdAt: COMMENTED_AT,
  })),
];

const queryOf = (body: Record<string, unknown>) => String(body.query ?? "");
const requestsNamed = (text: string) =>
  wire.requests.filter(({ body }) => queryOf(body).includes(text));
export const submits = () => requestsNamed("SubmitPendingReview");
export const pendingReads = () => requestsNamed("query PendingReviews");
export const bulkApplies = () => requestsNamed("mutation BulkApply");

function pendingPage(reviews: PendingReview[]) {
  const nodes = reviews.map((review) =>
    review === null
      ? null
      : {
          id: review.id,
          body: review.summary ?? "",
          createdAt: review.drafted ? DRAFTED_AT : COMMENTED_AT,
          comments: {
            pageInfo: { hasNextPage: !!review.later, endCursor: review.later ? "page2" : null },
            nodes: commentsOf(review),
          },
        },
  );
  return JSON.stringify({
    data: {
      viewer: { login: "agent" },
      repository: { pullRequest: { reviews: { pageInfo: { hasNextPage: false }, nodes } } },
    },
  });
}

/**
 * A GraphQL GitHub whose replies land in `replyState` (one state per reply, in order) and whose
 * caller holds `pending`. Reply `pN` gets comment ID `PRRC_pN`.
 */
export async function graphqlHarness(options: {
  replyState: string | string[];
  pending: PendingReview[];
  submit?: () => string;
  pendingAfterSubmit?: PendingReview[];
  /** Reviews GitHub no longer has after a submit: the author discarded them. */
  discarded?: string[];
  /** A raw answer to the state query that follows a failed submit. */
  states?: string;
  bulkErrors?: unknown[];
}) {
  let submitted = false;
  await serve((request, response) => {
    if (request.path === "/user") return response.end('{"login":"agent"}');
    const query = queryOf(request.body);
    if (query.includes("headRefOid"))
      return response.end('{"data":{"repository":{"pullRequest":{"headRefOid":"pushed"}}}}');
    if (query.includes("mutation BulkApply"))
      return response.end(
        JSON.stringify({
          data: Object.fromEntries(
            [options.replyState]
              .flat()
              .map((state, index) => [`p${index}`, { comment: { id: `PRRC_p${index}`, state } }]),
          ),
          ...(options.bulkErrors && { errors: options.bulkErrors }),
        }),
      );
    if (query.includes("query PendingReviewStates")) {
      if (options.states) return response.end(options.states);
      const { ids = [] } = (request.body.variables ?? {}) as { ids?: string[] };
      const still = new Set((options.pendingAfterSubmit ?? []).map((review) => review?.id));
      const nodes = ids.map((id) =>
        options.discarded?.includes(id)
          ? null
          : { id, state: still.has(id) ? "PENDING" : "COMMENTED" },
      );
      // GitHub answers a discarded review's ID with null beside a NOT_FOUND error (seen live).
      const errors = ids
        .map((id, index) => ({ id, index }))
        .filter(({ id }) => options.discarded?.includes(id))
        .map(({ id, index }) => ({
          type: "NOT_FOUND",
          path: ["nodes", index],
          message: `Could not resolve to a node with the global id of '${id}'.`,
        }));
      return response.end(
        JSON.stringify({
          data: { viewer: { login: "agent" }, nodes },
          ...(errors.length && { errors }),
        }),
      );
    }
    if (query.includes("query PendingReviewComments")) {
      const { id } = (request.body.variables ?? {}) as { id?: string };
      const review = options.pending.find((r) => r?.id === id);
      return response.end(
        JSON.stringify({
          data: {
            viewer: { login: "agent" },
            node: {
              comments: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: (review?.later ?? []).map((body, index) => ({
                  id: `${id}_later${index}`,
                  body,
                  createdAt: COMMENTED_AT,
                })),
              },
            },
          },
        }),
      );
    }
    if (query.includes("query PendingReviews"))
      return response.end(
        pendingPage(submitted ? (options.pendingAfterSubmit ?? []) : options.pending),
      );
    if (query.includes("SubmitPendingReview")) {
      submitted = true;
      return response.end(
        options.submit?.() ??
          '{"data":{"submitPullRequestReview":{"pullRequestReview":{"state":"COMMENTED"}}}}',
      );
    }
    return response.end('{"data":{}}');
  });
}

/**
 * One reply; `pendingReviews` stands in for the preflight's count when given. With `afterWait`,
 * the preflight saw an older head, so the run waits for the pushed one first.
 */
export const apply = (
  transport: "graphql" | "rest",
  thread = "PRRT_11",
  pendingReviews?: number,
  afterWait = false,
) =>
  runWithGithubTransport(transport, () =>
    applyResolveOptions(
      101,
      repo,
      {
        replyThreadIds: [thread],
        dismissMessage: message,
        ...(afterWait && { requireSha: "pushed" }),
      },
      ...(pendingReviews === undefined
        ? []
        : [{ pendingReviews, evidence: new Map(), ...(afterWait && { headSha: "older" }) }]),
    ),
  );
