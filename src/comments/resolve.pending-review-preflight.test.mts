import { describe, expect, it } from "vitest";
import { repo, wire } from "../../test-helpers/github/rest-read.test-support.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import { applyResolveOptions } from "./resolve.mts";
import {
  apply,
  bulkApplies,
  graphqlHarness,
  message,
  ours,
  pendingReads,
  submits,
} from "../../test-helpers/comments/pending-review.test-support.mts";

describe("pending reviews found before replying", () => {
  it("refuses before replying while the preflight counted a person's draft", async () => {
    await graphqlHarness({
      replyState: "SUBMITTED",
      pending: [{ id: "PRR_draft", bodies: ["A reviewer's own draft comment"] }],
    });
    const result = await apply("graphql", "PRRT_11", 1);
    expect(result.repliedThreads).toEqual([]);
    expect(result.errors[0]).toContain("PRR_draft");
    expect(result.instructions?.[0]).toContain("PRR_draft");
    expect(bulkApplies()).toHaveLength(0);
    expect(submits()).toHaveLength(0);
  });

  it("publishes pr-shepherd's pending review before replying when the preflight counted one", async () => {
    await graphqlHarness({
      replyState: "SUBMITTED",
      pending: [{ id: "PRR_ours", bodies: [ours] }],
    });
    const result = await apply("graphql", "PRRT_11", 1);
    expect(result.publishedPendingReviews).toEqual(["PRR_ours"]);
    expect(result.repliedThreads).toEqual(["PRRT_11"]);
    expect(result.errors).toEqual([]);
    expect(bulkApplies()).toHaveLength(1);
    expect(wire.requests.indexOf(submits()[0]!)).toBeLessThan(
      wire.requests.indexOf(bulkApplies()[0]!),
    );
  });

  it("still refuses before replying when a head wait followed the preflight's count", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [{ id: "PRR_draft", bodies: ["A reviewer's own draft comment"] }],
    });
    const result = await apply("graphql", "PRRT_11", 1, true);
    expect(result.repliedThreads).toEqual([]);
    expect(result.errors[0]).toContain("PRR_draft");
    expect(bulkApplies()).toHaveLength(0);
  });

  it("sends nothing when pr-shepherd's pending review stays pending before replying", async () => {
    await graphqlHarness({
      replyState: "SUBMITTED",
      pending: [{ id: "PRR_ours", bodies: [ours] }],
      submit: () =>
        '{"data":{"submitPullRequestReview":{"pullRequestReview":{"state":"PENDING"}}}}',
      pendingAfterSubmit: [{ id: "PRR_ours", bodies: [ours] }],
    });
    const result = await runWithGithubTransport("graphql", () =>
      applyResolveOptions(
        101,
        repo,
        {
          replyThreadIds: ["PRRT_11"],
          resolveThreadIds: ["PRRT_11"],
          minimizeCommentIds: ["IC_1"],
          dismissReviewIds: ["PRR_old"],
          dismissMessage: message,
        },
        { pendingReviews: 1, evidence: new Map() },
      ),
    );
    expect(result.repliedThreads).toEqual([]);
    expect(result.unrepliedThreads).toEqual(["PRRT_11"]);
    expect(result.unresolvedThreads).toEqual(["PRRT_11"]);
    expect(result.unminimizedComments).toEqual(["IC_1"]);
    expect(result.undismissedReviews).toEqual(["PRR_old"]);
    expect(result.errors.some((error) => error.includes("PRR_ours"))).toBe(true);
    expect(result.instructions).toEqual(["Rerun this command unchanged."]);
    expect(bulkApplies()).toHaveLength(0);
  });

  it("reads nothing before replying when the preflight counted no pending review", async () => {
    await graphqlHarness({ replyState: "SUBMITTED", pending: [] });
    const result = await apply("graphql", "PRRT_11", 0);
    expect(result.repliedThreads).toEqual(["PRRT_11"]);
    expect(pendingReads()).toHaveLength(0);
  });

  it("reports a pending reply it could not check because the run hit a rate limit", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [{ id: "PRR_ours", bodies: [ours] }],
      bulkErrors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded", path: ["r0"] }],
    });
    const result = await apply("graphql");
    expect(result.repliedThreads).toEqual(["PRRT_11"]);
    expect(result.rateLimit).toBeDefined();
    expect(pendingReads()).toHaveLength(0);
    expect(result.errors.some((error) => error.includes("pending review"))).toBe(true);
    expect(result.instructions?.some((step) => step.includes("Do not resend"))).toBe(true);
  });
});
