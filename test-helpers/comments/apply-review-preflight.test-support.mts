import { wire, serve, repo, comment } from "../github/rest-read.test-support.mts";
import { answerRestReply } from "./apply-review-rest-wire.mts";
import { runWithGithubTransport } from "../../src/github/transport.mts";
import { addPrShepherdMarker } from "../../src/comments/marker.mts";
import { runResolveMutate } from "../../src/commands/resolve-mutate.mts";

export const HEAD = "a".repeat(40);
export const message = "Fixed.";
export const key = { owner: repo.owner, repo: repo.name, pr: 101 };

export interface Fixture {
  head: string;
  /** Head returned by GetPrHeadSha, when it differs from the preflight's view. */
  polledHead?: string;
  failPreflight: boolean;
  /** This login's pending reviews, as the preflight counts them. */
  pendingReviews: number;
  failMutation: boolean;
  /** Fail the recovery read that settles recorded reply intents. */
  failRecovery?: boolean;
  replied: boolean;
  /** The reply's `state`: `PENDING` puts it in this login's draft; `STRANDED`, in a submitted review. */
  replyState?: string;
  /** The reply's text after the user edits it; the marked message when unset. */
  replyBody?: string;
  /** The REST reply POST's answer instead of a created comment; no reply lands. */
  restReplyError?: { status: number; message: string };
  /** The reply POST spends the last REST `core` request. */
  restQuotaSpent?: boolean;
  /** Thread id -> comment count; more than 100 pages the comments connection. */
  threads: Record<string, number>;
}

function threadNode(
  id: string,
  count: number,
  cursor: string | null,
  replied: boolean,
  replyState?: string,
  replyBody?: string,
) {
  const all = Array.from({ length: count }, (_, index) =>
    comment(index + 1, index ? 1 : undefined),
  );
  const bodies = [
    ...all,
    ...(replied
      ? [
          {
            ...comment(9999, 1),
            body: replyBody ?? addPrShepherdMarker(message),
            user: { login: "agent", type: "User" },
            ...(replyState && { state: replyState }),
          },
        ]
      : []),
  ];
  const start = cursor ? Number(cursor) : 0;
  const page = bodies.slice(start, start + 100);
  const hasNextPage = start + 100 < bodies.length;
  return {
    __typename: "PullRequestReviewThread",
    id,
    pullRequest: { number: 101, repository: { nameWithOwner: "octocat/hello-world" } },
    comments: {
      totalCount: bodies.length,
      pageInfo: { hasNextPage, endCursor: hasNextPage ? String(start + 100) : null },
      nodes: page.map((item) => ({
        id: item.node_id,
        databaseId: item.id,
        body: item.body,
        ...("state" in item && {
          state: item.state === "STRANDED" ? "PENDING" : item.state,
          pullRequestReview: { state: item.state === "STRANDED" ? "COMMENTED" : item.state },
        }),
        author: { login: item.user.login },
      })),
    },
  };
}

export async function harness(overrides: Partial<Fixture> = {}): Promise<Fixture> {
  const fixture: Fixture = {
    head: HEAD,
    failPreflight: false,
    pendingReviews: 0,
    failMutation: false,
    replied: false,
    threads: { PRRT_a: 1 },
    ...overrides,
  };
  await serve((request, response) => {
    const query = String(request.body.query);
    const variables = (request.body.variables ?? {}) as Record<string, unknown>;
    const name = query.match(/\b(?:query|mutation)\s+(\w+)/)?.[1];
    const nodes = (ids: unknown) =>
      (ids as string[]).map((id) =>
        id in fixture.threads
          ? threadNode(
              id,
              fixture.threads[id]!,
              (variables.cursor as string) ?? null,
              fixture.replied,
              fixture.replyState,
              fixture.replyBody,
            )
          : null,
      );
    const send = (data: unknown) => response.end(JSON.stringify({ data }));
    if (answerRestReply(fixture, request, response)) return;
    if (name === "ApplyReviewPreflight") {
      if (fixture.failPreflight) {
        response.end('{"data":null,"errors":[{"message":"Something went wrong"}]}');
      } else
        send({
          repository: {
            pullRequest: {
              headRefOid: fixture.head,
              pendingReviews: { totalCount: fixture.pendingReviews },
            },
          },
          viewer: { login: "agent" },
          nodes: nodes(variables.ids),
        });
    } else if (name === "GetPrHeadSha")
      send({ repository: { pullRequest: { headRefOid: fixture.polledHead ?? fixture.head } } });
    else if (name === "ReviewUnresolvedThreads") send({ repository: null });
    else if (name === "ReplyRecoveryEvidence" && fixture.failRecovery)
      response.end('{"data":null,"errors":[{"message":"Something went wrong"}]}');
    else if (name === "ReplyRecoveryEvidence" || name === "ReplyThreadTranscripts")
      send({ viewer: { login: "agent" }, nodes: nodes(variables.ids) });
    else if (name === "ReplyThreadComments")
      send({
        node: threadNode(
          variables.id as string,
          fixture.threads[variables.id as string]!,
          variables.cursor as string,
          fixture.replied,
          fixture.replyState,
          fixture.replyBody,
        ),
      });
    else if (name === "BulkApply") {
      if (fixture.failMutation) {
        fixture.replied = true;
        response.statusCode = 503;
        response.end('{"message":"Service Unavailable"}');
      } else {
        const replies = [...query.matchAll(/p(\d+): addPullRequestReviewThreadReply/g)];
        const resolves = [...query.matchAll(/r(\d+): resolveReviewThread/g)];
        send({
          ...Object.fromEntries(replies.map(([, i]) => [`p${i}`, { comment: { id: `C${i}` } }])),
          ...Object.fromEntries(
            resolves.map(([, i]) => [`r${i}`, { thread: { isResolved: true } }]),
          ),
        });
      }
    } else response.end("[]");
  });
  return fixture;
}

export function applyReview(
  replyThreadIds: string[],
  requireSha?: string,
  adoptExistingReplies?: boolean,
  resolveThreadIds?: string[],
  other?: { minimizeCommentIds?: string[]; dismissReviewIds?: string[] },
) {
  return runWithGithubTransport("graphql", () =>
    runResolveMutate({
      prNumber: 101,
      targetRepository: repo,
      format: "json",
      replyThreadIds,
      dismissMessage: message,
      ...(requireSha && { requireSha }),
      ...(adoptExistingReplies && { adoptExistingReplies }),
      ...(resolveThreadIds && { resolveThreadIds }),
      ...other,
    }),
  );
}

/** GraphQL operation names in order, with each REST reply POST as `RestReply`. */
export function operations(): string[] {
  return wire.requests
    .filter(
      (request) =>
        request.path === "/graphql" ||
        (request.method === "POST" && request.path.endsWith("/replies")),
    )
    .map((request) =>
      request.path === "/graphql"
        ? (String(request.body.query).match(/\b(?:query|mutation)\s+(\w+)/)?.[1] ?? "")
        : "RestReply",
    );
}

export { wire, comment };
