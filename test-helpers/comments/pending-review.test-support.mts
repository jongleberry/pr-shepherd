import { wire, serve, repo } from "../github/rest-read.test-support.mts";
import { runWithGithubTransport } from "../../src/github/transport.mts";
import { addPrShepherdMarker } from "../../src/comments/marker.mts";
import { applyResolveOptions } from "../../src/comments/resolve.mts";

// Issue 943: concurrent replies from one login left pending reviews behind, and every later
// reply joined one, unpublished, while apply review reported success.
export const message = "Fixed in the current head";
export const ours = addPrShepherdMarker("An earlier reply");

/** A pending review: its inline comment bodies, and a summary when a person wrote one. */
type PendingReview = { id: string; bodies: string[]; summary?: string } | null;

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
          comments: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: review.bodies.map((body) => ({ body })),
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

/** A GraphQL GitHub whose reply lands in `replyState` and whose caller holds `pending`. */
export async function graphqlHarness(options: {
  replyState: string;
  pending: PendingReview[];
  submit?: () => string;
  pendingAfterSubmit?: PendingReview[];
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
          data: { p0: { comment: { id: "PRRC_new", state: options.replyState } } },
          ...(options.bulkErrors && { errors: options.bulkErrors }),
        }),
      );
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
