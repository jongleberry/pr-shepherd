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
    // REST cannot read thread state here: it stays unknown instead of reading as unresolved.
    expect(items[1]).not.toHaveProperty("isResolved");
    expect(wire.requests.every((request) => request.method === "GET")).toBe(true);
  });
});
