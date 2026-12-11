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

  it("exits 75 when another reply call held the PR's reply lock, since a rerun clears it", () => {
    const code = applyReviewResultToExitCode({
      replyLockBusy: true,
      errors: ["Nothing was sent: another `apply review` with replies on this PR was running."],
    });
    expect(code).toBe(EXIT.TEMPFAIL);
  });
});
