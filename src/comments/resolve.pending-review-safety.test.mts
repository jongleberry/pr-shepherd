import { describe, expect, it } from "vitest";
import {
  apply,
  graphqlHarness,
  ours,
  submits,
} from "../../test-helpers/comments/pending-review.test-support.mts";

describe("pending reviews Shepherd must not publish", () => {
  it("leaves a review whose summary a person wrote, even when every comment is Shepherd's", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [{ id: "PRR_summary", bodies: [ours], summary: "Half-written review notes" }],
    });
    const result = await apply("graphql");
    expect(result.publishedPendingReviews).toBeUndefined();
    expect(result.errors.some((error) => error.includes("PRR_summary"))).toBe(true);
    expect(submits()).toHaveLength(0);
  });

  it("publishes nothing when GitHub returns an unreadable pending review", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [null, { id: "PRR_ours", bodies: [ours] }],
    });
    const result = await apply("graphql");
    expect(result.repliedThreads).toEqual(["PRRT_11"]);
    expect(result.publishedPendingReviews).toBeUndefined();
    expect(result.errors.some((error) => error.includes("unreadable"))).toBe(true);
    expect(submits()).toHaveLength(0);
  });

  it("stops submitting and reports the rate limit when a submit hits one", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [
        { id: "PRR_first", bodies: [ours] },
        { id: "PRR_second", bodies: [ours] },
      ],
      submit: () =>
        '{"data":null,"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded"}]}',
    });
    const result = await apply("graphql");
    expect(result.rateLimit).toBeDefined();
    expect(submits()).toHaveLength(1);
    expect(result.instructions?.some((step) => step.includes("Do not resend"))).toBe(true);
  });
});
