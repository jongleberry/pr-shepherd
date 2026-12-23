import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./client.mts", () => ({ graphql: vi.fn(), graphqlWithRateLimit: vi.fn() }));

import { EXIT } from "../exit-codes.mts";
import { graphql, graphqlWithRateLimit } from "./client.mts";
import { REVIEW_ITEMS_QUERY } from "./queries.mts";
import { fetchReviewItems } from "./review-items.mts";

const mockGraphql = vi.mocked(graphql);
const mockPage = vi.mocked(graphqlWithRateLimit);
const REPO = { owner: "owner", name: "repo" };
const PULL = { id: "PR_42" };

function body(id: string, text: string) {
  return {
    id,
    isMinimized: false,
    url: `https://example/${id}`,
    authorAssociation: "MEMBER",
    author: { __typename: "User", login: "alice" },
    body: text,
  };
}

function thread(id: string, nodes: unknown[], endCursor: string | null = null) {
  return {
    __typename: "PullRequestReviewThread",
    id,
    isResolved: false,
    isOutdated: true,
    path: "src/foo.ts",
    line: 5,
    startLine: null,
    pullRequest: PULL,
    comments: { pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes },
  };
}

function respond(nodes: unknown[], errors?: unknown[], pullRequest: unknown = PULL) {
  mockGraphql.mockResolvedValue({ data: { repository: { pullRequest }, nodes }, errors } as never);
}

describe("fetchReviewItems over GraphQL", () => {
  beforeEach(() => {
    mockGraphql.mockReset();
    mockPage.mockReset();
  });

  it("returns each item type in request order with its full body", async () => {
    const long = "x".repeat(20_000);
    respond([
      {
        __typename: "PullRequestReview",
        state: "CHANGES_REQUESTED",
        pullRequest: PULL,
        ...body("PRR_1", long),
      },
      thread("PRRT_1", [body("PRRC_1", long), body("PRRC_2", "reply")]),
      { __typename: "IssueComment", pullRequest: PULL, ...body("IC_1", "hi"), isMinimized: true },
    ]);

    const items = await fetchReviewItems(42, REPO, ["PRR_1", "PRRT_1", "IC_1"]);

    expect(items).toMatchObject([
      { type: "review", id: "PRR_1", state: "CHANGES_REQUESTED", body: long },
      {
        type: "thread",
        id: "PRRT_1",
        isResolved: false,
        isOutdated: true,
        comments: [
          { id: "PRRC_1", body: long },
          { id: "PRRC_2", body: "reply" },
        ],
      },
      { type: "comment", id: "IC_1", isMinimized: true, body: "hi" },
    ]);
    expect(mockGraphql).toHaveBeenCalledWith(
      REVIEW_ITEMS_QUERY,
      { owner: "owner", repo: "repo", pr: 42, ids: ["PRR_1", "PRRT_1", "IC_1"] },
      { allowPartialData: true },
    );
  });

  it("keeps the found items when another ID is unknown, foreign, or not a review item", async () => {
    respond(
      [
        null,
        { ...thread("PRRT_other", [body("PRRC_9", "other PR")]), pullRequest: { id: "PR_7" } },
        { __typename: "Label" },
        { __typename: "PullRequestReviewComment", pullRequest: PULL, ...body("PRRC_1", "found") },
      ],
      [{ type: "NOT_FOUND", path: ["nodes", 0], message: "Could not resolve to a node" }],
    );

    expect(await fetchReviewItems(42, REPO, ["bad", "PRRT_other", "LA_1", "PRRC_1"])).toMatchObject(
      [null, null, null, { type: "comment", body: "found" }],
    );
  });

  it("fails on any other partial error instead of reporting the item as missing", async () => {
    respond([null], [{ type: "FORBIDDEN", path: ["nodes", 0], message: "no access" }]);
    await expect(fetchReviewItems(42, REPO, ["PRRT_1"])).rejects.toThrow("no access");
  });

  it("reads the later comment pages of a long thread", async () => {
    respond([thread("PRRT_1", [body("PRRC_1", "first")], "cursor")]);
    mockPage.mockResolvedValue({
      data: {
        node: {
          comments: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [body("PRRC_101", "last")],
          },
        },
      },
    } as never);

    const [item] = await fetchReviewItems(42, REPO, ["PRRT_1"]);
    expect(item).toMatchObject({ comments: [{ body: "first" }, { body: "last" }] });
  });

  it("asks for a retry rather than printing a partial transcript", async () => {
    respond([thread("PRRT_1", [body("PRRC_1", "first"), null])]);
    await expect(fetchReviewItems(42, REPO, ["PRRT_1"])).rejects.toMatchObject({
      exitCode: EXIT.TEMPFAIL,
    });
  });

  it("fails when the PR does not exist", async () => {
    respond([null], undefined, null);
    await expect(fetchReviewItems(42, REPO, ["PRRT_1"])).rejects.toThrow("PR #42 not found");
  });
});
