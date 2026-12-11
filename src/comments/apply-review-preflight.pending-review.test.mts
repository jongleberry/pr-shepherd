import { describe, expect, it } from "vitest";
import {
  HEAD,
  applyReview,
  harness,
  message,
  operations,
  wire,
} from "../../test-helpers/comments/apply-review-preflight.test-support.mts";
import { repo } from "../../test-helpers/github/rest-read.test-support.mts";
import { runResolveMutate } from "../commands/resolve-mutate.mts";
import { runWithGithubTransport } from "../github/transport.mts";

// Issue 943: a positive pending-review count from the preflight hands the PR to the user before
// any other GitHub request.
describe("apply review preflight with a pending review", () => {
  it("hands off without a mutation when the preflight counts a pending review", async () => {
    await harness({ pendingReviews: 1 });

    const result = await applyReview(["PRRT_a"], HEAD);

    expect(String(wire.requests[0]?.body.query)).toContain("reviews(states: PENDING)");
    expect(operations()).toEqual(["ApplyReviewPreflight"]);
    expect(result).toMatchObject({ pendingReview: true, unrepliedThreads: ["PRRT_a"] });
  });

  it("hands off before the dismissal guard and every other read", async () => {
    await harness({ pendingReviews: 1 });

    const result = await runWithGithubTransport("graphql", () =>
      runResolveMutate({
        prNumber: 101,
        targetRepository: repo,
        format: "json",
        replyThreadIds: ["PRRT_a"],
        resolveThreadIds: ["PRRT_a"],
        dismissReviewIds: ["PRR_old"],
        minimizeCommentIds: ["IC_old"],
        dismissMessage: message,
      }),
    );

    expect(wire.requests).toHaveLength(1);
    expect(result).toMatchObject({
      pendingReview: true,
      unrepliedThreads: ["PRRT_a"],
      unresolvedThreads: ["PRRT_a"],
      undismissedReviews: ["PRR_old"],
      unminimizedComments: ["IC_old"],
    });
  });

  it("reads no further page of a long thread once the count is positive", async () => {
    await harness({ pendingReviews: 1, threads: { PRRT_a: 150 } });

    const result = await applyReview(["PRRT_a"], HEAD);

    expect(operations()).toEqual(["ApplyReviewPreflight"]);
    expect(result.pendingReview).toBe(true);
  });

  it("hands off before waiting for a head the preflight has not seen yet", async () => {
    await harness({ head: "b".repeat(40), pendingReviews: 1 });

    const result = await applyReview(["PRRT_a"], HEAD);

    expect(operations()).toEqual(["ApplyReviewPreflight"]);
    expect(result.pendingReview).toBe(true);
  });
});
