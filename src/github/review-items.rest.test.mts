import { describe, expect, it } from "vitest";
import {
  comment,
  prefix,
  repo,
  serve,
  wire,
} from "../../test-helpers/github/rest-read.test-support.mts";
import { fetchReviewItems } from "./review-items.mts";
import { runWithGithubTransport } from "./transport.mts";

describe("fetchReviewItems over REST", () => {
  it("finds threads, thread comments, PR comments and reviews, with GETs only", async () => {
    const root = comment(11);
    const issue = { ...comment(21), node_id: "IC_21", body: "PR comment" };
    const review = {
      ...comment(31),
      node_id: "PRR_31",
      body: "please fix",
      state: "CHANGES_REQUESTED",
      commit_id: "aaa111",
      submitted_at: "2026-01-01T00:00:00Z",
    };
    await serve((request, response) => {
      const path = request.path.split("?")[0];
      if (path === `${prefix}/pulls/101/comments`)
        response.end(JSON.stringify([root, comment(12, 11)]));
      else if (path === `${prefix}/issues/101/comments`) response.end(JSON.stringify([issue]));
      else if (path === `${prefix}/pulls/101/reviews`) response.end(JSON.stringify([review]));
      else if (path === "/user") response.end(JSON.stringify({ login: root.user.login }));
      else response.end("[]");
    });

    const items = await runWithGithubTransport("rest", () =>
      fetchReviewItems(101, repo, ["PRR_31", "rest-thread-11", root.node_id, "IC_21", "missing"]),
    );

    expect(items).toMatchObject([
      { type: "review", state: "CHANGES_REQUESTED", body: "please fix" },
      {
        type: "thread",
        id: "rest-thread-11",
        comments: [{ body: "feedback 11" }, { body: "feedback 12" }],
      },
      { type: "comment", body: "feedback 11" },
      { type: "comment", body: "PR comment" },
      null,
    ]);
    // Your own items are marked alone, as they are inside their thread.
    for (const item of [items[0], items[2], items[3]])
      expect(item).toMatchObject({ viewerDidAuthor: true });
    // REST cannot read thread state here: it stays unknown instead of reading as unresolved.
    expect(items[1]).not.toHaveProperty("isResolved");
    expect(wire.requests.every((request) => request.method === "GET")).toBe(true);
  });

  const issueNode = (id: string) => ({
    __typename: "IssueComment",
    id,
    body: `body ${id}`,
    url: `https://example/${id}`,
    pullRequest: { id: "PR_101" },
  });

  async function serveBoth(): Promise<void> {
    await serve((request, response) => {
      const path = request.path.split("?")[0];
      if (path === "/graphql")
        response.end(
          JSON.stringify({
            data: {
              repository: { pullRequest: { id: "PR_101" } },
              nodes: [issueNode("IC_1"), issueNode("IC_2")],
            },
          }),
        );
      else if (path === `${prefix}/pulls/101/comments`)
        response.end(JSON.stringify([comment(11), comment(12, 11)]));
      else response.end("[]");
    });
  }

  it("reads a REST-only thread ID beside GraphQL items in auto mode, in request order", async () => {
    await serveBoth();

    const items = await runWithGithubTransport("auto", () =>
      fetchReviewItems(101, repo, ["IC_1", "rest-thread-11", "IC_2"]),
    );

    expect(items).toMatchObject([
      { type: "comment", id: "IC_1" },
      { type: "thread", id: "rest-thread-11", comments: [{ body: "feedback 11" }, {}] },
      { type: "comment", id: "IC_2" },
    ]);
  });

  it("sends no GraphQL request when every ID is REST-only", async () => {
    await serveBoth();

    const items = await runWithGithubTransport("auto", () =>
      fetchReviewItems(101, repo, ["rest-thread-11"]),
    );

    expect(items).toMatchObject([{ type: "thread", id: "rest-thread-11" }]);
    expect(wire.requests.some((request) => request.path === "/graphql")).toBe(false);
  });

  it("refuses a REST-only thread ID when the caller chose GraphQL", async () => {
    await serveBoth();

    await expect(
      runWithGithubTransport("graphql", () => fetchReviewItems(101, repo, ["rest-thread-11"])),
    ).rejects.toThrow("rest-thread-11");
    expect(wire.requests).toHaveLength(0);
  });
});
