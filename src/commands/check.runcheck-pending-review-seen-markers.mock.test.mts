import { describe, it, expect } from "vitest";
import {
  registerHooks,
  BASE_OPTS,
  makeBatchData,
  makeThread,
  mockFetchPrBatch,
  mockMarkSeen,
} from "../../test-helpers/commands/check.test-support.mts";
import { runCheck } from "./check.mts";

registerHooks();

function batchWithPendingReviews(viewerPendingReviews: number) {
  const data = makeBatchData({
    reviewThreads: [makeThread({ id: "t-new", author: "reviewer", authorType: "User" })],
  });
  return { ...data, viewerAuthorization: { ...data.viewerAuthorization!, viewerPendingReviews } };
}

describe("runCheck — seen markers while this login holds a pending review (issue 948)", () => {
  it("leaves a new thread unseen while iterate escalates pending-review", async () => {
    mockFetchPrBatch.mockResolvedValue({ data: batchWithPendingReviews(1) });

    const report = await runCheck(BASE_OPTS);

    expect(report.threads.actionable.map((t) => t.id)).toContain("t-new");
    expect(mockMarkSeen).not.toHaveBeenCalledWith(expect.anything(), "t-new", expect.anything());
  });

  it("marks the same thread seen once no pending review remains", async () => {
    mockFetchPrBatch.mockResolvedValue({ data: batchWithPendingReviews(0) });

    await runCheck(BASE_OPTS);

    expect(mockMarkSeen).toHaveBeenCalledWith(expect.anything(), "t-new", expect.anything());
  });
});
