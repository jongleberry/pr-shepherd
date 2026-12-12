import { describe, expect, it } from "vitest";
import { repo, serve, wire } from "../../test-helpers/github/rest-read.test-support.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import { applyResolveOptions } from "./resolve.mts";

// Issue 967: GitHub runs aliased reply mutations one after another, and a 10-reply request hit
// the gateway's timeout partway through. Replies that fall back to GraphQL go a few per request.
const message = "Fixed in the current head";

const bulkApplies = () =>
  wire.requests
    .map(({ body }) => String(body.query ?? ""))
    .filter((query) => query.includes("mutation BulkApply"));
const replyAliases = (query: string) =>
  query.match(/addPullRequestReviewThreadReply/g)?.length ?? 0;

/** What the next `BulkApply` answers for each reply. */
const reply = {
  state: "SUBMITTED",
  reviewState: "COMMENTED" as string | null,
  /** GraphQL could not read the reply's review: it comes back null with a field error. */
  reviewUnread: false,
};

/** Every reply comes back in `state`, in a review of `reviewState` (null: no review). */
async function graphqlGithub(state = "SUBMITTED", reviewState: string | null = "COMMENTED") {
  Object.assign(reply, { state, reviewState, reviewUnread: false });
  await serve((request, response) => {
    if (request.path === "/user") return response.end('{"login":"agent"}');
    const query = String(request.body.query ?? "");
    if (!query.includes("mutation BulkApply")) return response.end('{"data":{}}');
    const data = Object.fromEntries([
      ...Array.from({ length: replyAliases(query) }, (_, i) => [
        `p${i}`,
        {
          comment: {
            id: `PRRC_p${i}`,
            state: reply.state,
            pullRequestReview: reply.reviewState === null ? null : { state: reply.reviewState },
          },
        },
      ]),
      ...Array.from({ length: 10 }, (_, i) => [`r${i}`, { thread: { isResolved: true } }]),
    ]);
    const errors = reply.reviewUnread
      ? [{ message: "Something went wrong", path: ["p0", "comment", "pullRequestReview"] }]
      : undefined;
    return response.end(JSON.stringify({ data, ...(errors && { errors }) }));
  });
}

const apply = (replyThreadIds: string[], resolveThreadIds: string[] = []) =>
  runWithGithubTransport("graphql", () =>
    applyResolveOptions(101, repo, { replyThreadIds, resolveThreadIds, dismissMessage: message }),
  );

describe("GraphQL fallback reply chunks", () => {
  it("sends at most three replies per request, filling the rest of a request with other work", async () => {
    await graphqlGithub();
    const replies = Array.from({ length: 7 }, (_, i) => `PRRT_${i}`);
    const resolves = Array.from({ length: 8 }, (_, i) => `PRRT_r${i}`);

    const result = await apply(replies, resolves);

    expect(bulkApplies().map(replyAliases)).toEqual([3, 3, 1]);
    expect(bulkApplies().map((query) => query.split("\n").length - 2)).toEqual([3, 3, 9]);
    expect(result.repliedThreads).toEqual(replies);
    expect(result.resolvedThreads).toEqual(resolves);
    expect(result.errors).toEqual([]);
  });

  it("lists every later operation as pending when a chunk stops partway", async () => {
    await graphqlGithub("PENDING", "PENDING");
    const replies = Array.from({ length: 5 }, (_, i) => `PRRT_${i}`);

    const result = await apply(replies, ["PRRT_x"]);

    expect(bulkApplies()).toHaveLength(1);
    expect(result.repliedThreads).toEqual(replies.slice(0, 3));
    expect(result.unrepliedThreads).toEqual(replies.slice(3));
    expect(result.unresolvedThreads).toEqual(["PRRT_x"]);
    expect(result.pendingReview).toBe(true);
  });
});

describe("a reply GitHub leaves pending outside any pending review", () => {
  it.each([
    ["a submitted review", "COMMENTED"],
    ["no review", null],
  ])("is reported as stranded in %s, not as replied or as a pending review", async (_, state) => {
    await graphqlGithub("PENDING", state);

    const result = await apply(["PRRT_a"]);

    expect(result.repliedThreads).toEqual([]);
    expect(result.strandedReplies).toEqual([{ threadId: "PRRT_a", commentId: "PRRC_p0" }]);
    expect(result.pendingReview).toBeUndefined();
    expect(result.errors).toEqual([
      "PRRT_a: GitHub left the reply `PRRC_p0` pending outside any pending review, where only this login can see it; rerun apply review for this thread to post it again.",
    ]);
    expect(result.instructions).toEqual([
      "Optional: delete the stranded copy `PRRC_p0` on `PRRT_a`, which only this login can see: `gh api graphql -f query='mutation { deletePullRequestReviewComment(input: { id: \"PRRC_p0\" }) { clientMutationId } }'`",
    ]);
  });

  it("records no uncertain outcome, so the next run sends the reply again", async () => {
    await graphqlGithub("PENDING", null);
    await apply(["PRRT_a"]);

    // The user deletes the stranded copy and reruns the same command.
    Object.assign(reply, { state: "SUBMITTED", reviewState: "COMMENTED" });
    const retried = await apply(["PRRT_a"]);

    expect(retried).toMatchObject({ repliedThreads: ["PRRT_a"], errors: [] });
    expect(bulkApplies()).toHaveLength(2);
  });

  it("is treated as in a draft, with no delete command, when GraphQL could not read its review", async () => {
    await graphqlGithub("PENDING", null);
    reply.reviewUnread = true;

    const result = await apply(["PRRT_a"]);

    expect(result.strandedReplies).toBeUndefined();
    expect(result.repliedThreads).toEqual(["PRRT_a"]);
    expect(result.pendingReview).toBe(true);
  });

  it("stops the batch, so no later chunk resolves a thread whose reply is stranded", async () => {
    await graphqlGithub("PENDING", "COMMENTED");
    const replies = ["PRRT_a", "PRRT_b", "PRRT_c", "PRRT_d"];

    const result = await apply(replies, ["PRRT_a"]);

    expect(bulkApplies()).toHaveLength(1);
    expect(result.resolvedThreads).toEqual([]);
    expect(result.unrepliedThreads).toEqual(replies);
    expect(result.unresolvedThreads).toEqual(["PRRT_a"]);
  });
});
