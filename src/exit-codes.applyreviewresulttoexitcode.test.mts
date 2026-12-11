import { describe, expect, it } from "vitest";
import { EXIT, applyReviewResultToExitCode } from "./exit-codes.mts";

describe("applyReviewResultToExitCode", () => {
  it("keeps a pending-review stop at 69 when the batch also hit a rate limit", () => {
    const code = applyReviewResultToExitCode({
      pendingReview: true,
      errors: ["GitHub added the replies to PRRT_1 to this login's pending review on this PR."],
      rateLimit: { message: "GraphQL quota exhausted" } as never,
    });
    expect(code).toBe(EXIT.UNAVAILABLE);
  });
});
