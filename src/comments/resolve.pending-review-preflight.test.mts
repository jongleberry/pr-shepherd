import { describe, expect, it } from "vitest";
import {
  apply,
  bulkApplies,
  graphqlHarness,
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
