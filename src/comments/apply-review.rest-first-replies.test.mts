import { unlink } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  HEAD,
  applyReview,
  harness,
  operations,
} from "../../test-helpers/comments/apply-review-preflight.test-support.mts";

// Issue 967: concurrent GraphQL replies that name no review can leave reviews pending, where
// GitHub's REST reply endpoint publishes each one. On the GraphQL transport, replies go through
// REST first, and the chunk's other operations follow through GraphQL.
describe("apply review replies through REST first", () => {
  it("sends the reply through REST, then resolves the thread through GraphQL", async () => {
    await harness();

    const result = await applyReview(["PRRT_a"], HEAD, false, ["PRRT_a"]);

    expect(result).toMatchObject({
      repliedThreads: ["PRRT_a"],
      resolvedThreads: ["PRRT_a"],
      errors: [],
    });
    expect(operations()).toEqual(["ApplyReviewPreflight", "RestReply", "BulkApply"]);
  });

  it("hands the PR off when GitHub refuses the reply for a pending review, and resolves nothing", async () => {
    await harness({
      restReplyError: {
        status: 422,
        message: "user_id can only have one pending review per pull request",
      },
    });

    const result = await applyReview(["PRRT_a"], HEAD, false, ["PRRT_a"]);

    expect(result).toMatchObject({
      pendingReview: true,
      repliedThreads: [],
      resolvedThreads: [],
      unrepliedThreads: ["PRRT_a"],
      unresolvedThreads: ["PRRT_a"],
    });
    expect(result.errors.join("\n")).toContain("because this login holds a pending review");
    expect(operations()).toEqual(["ApplyReviewPreflight", "RestReply"]);
  });

  it("does not retry an uncertain REST reply through GraphQL, and resolves nothing", async () => {
    await harness({ restReplyError: { status: 503, message: "Service Unavailable" } });

    const result = await applyReview(["PRRT_a"], HEAD, false, ["PRRT_a"]);

    expect(result).toMatchObject({
      repliedThreads: [],
      resolvedThreads: [],
      unrepliedThreads: ["PRRT_a"],
      unresolvedThreads: ["PRRT_a"],
    });
    expect(operations()).toEqual(["ApplyReviewPreflight", "RestReply"]);
  });

  it("finishes without a rate-limit stop when the last reply spends the REST quota", async () => {
    await harness({ restQuotaSpent: true });

    const result = await applyReview(["PRRT_a"], HEAD);

    expect(result).toMatchObject({ repliedThreads: ["PRRT_a"], errors: [] });
    expect(result.rateLimit).toBeUndefined();
  });

  it("stops with a rate limit when the quota runs out before the chunk's last reply", async () => {
    await harness({ restQuotaSpent: true, threads: { PRRT_a: 1, PRRT_b: 1 } });

    const result = await applyReview(["PRRT_a", "PRRT_b"], HEAD);

    expect(result).toMatchObject({ repliedThreads: ["PRRT_a"], unrepliedThreads: ["PRRT_b"] });
    expect(result.rateLimit).toBeDefined();
    expect(sends()).toHaveLength(1);
  });

  it("stops with a rate limit when the quota runs out before the GraphQL fallback replies", async () => {
    await harness({ restQuotaSpent: true });

    const result = await applyReview(["PRRT_a", "PRRT_missing"], HEAD);

    expect(result).toMatchObject({
      repliedThreads: ["PRRT_a"],
      unrepliedThreads: ["PRRT_missing"],
    });
    expect(result.rateLimit).toBeDefined();
    expect(operations()).not.toContain("BulkApply");
  });

  it("withholds the resolve when a reply fails for any other reason", async () => {
    await harness({ restReplyError: { status: 422, message: "Validation Failed" } });

    const result = await applyReview(["PRRT_a"], HEAD, false, ["PRRT_a"]);

    expect(result).toMatchObject({
      repliedThreads: [],
      resolvedThreads: [],
      unresolvedThreads: ["PRRT_a"],
    });
    expect(result.pendingReview).toBeUndefined();
    expect(operations()).not.toContain("BulkApply");
  });

  it("skips a denied reply once and still resolves its thread", async () => {
    await harness({
      restReplyError: { status: 403, message: "Resource not accessible by integration" },
    });

    const result = await applyReview(["PRRT_a"], HEAD, false, ["PRRT_a"]);

    expect(result).toMatchObject({ repliedThreads: [], resolvedThreads: ["PRRT_a"] });
    expect(result.deniedIds).toEqual(["PRRT_a"]);
    expect(operations()).toEqual(["ApplyReviewPreflight", "RestReply", "BulkApply"]);
  });

  it("stops on a cloud session refusal of the reply, and resolves nothing", async () => {
    await harness({
      restReplyError: { status: 403, message: "GitHub API is not enabled for this session" },
    });

    const result = await applyReview(["PRRT_a"], HEAD, false, ["PRRT_a"]);

    expect(result).toMatchObject({ repliedThreads: [], resolvedThreads: [] });
    expect(result.sessionRefusal).toContain("not enabled for this session");
    expect(operations()).not.toContain("BulkApply");
  });

  it("names the record to clear when an uncertain reply did not land, then sends it once cleared", async () => {
    const fixture = await harness({
      restReplyError: { status: 503, message: "Service Unavailable" },
    });
    await applyReview(["PRRT_a"], HEAD);
    delete fixture.restReplyError;

    const blocked = await applyReview(["PRRT_a"], HEAD);
    expect(blocked).toMatchObject({ repliedThreads: [], unrepliedThreads: ["PRRT_a"] });
    const record = /rm -- '([^']+)'/.exec(blocked.errors.join("\n"))?.[1];
    expect(record).toBeDefined();
    expect(sends()).toHaveLength(1);

    await unlink(record!);
    const sent = await applyReview(["PRRT_a"], HEAD);
    expect(sent).toMatchObject({ repliedThreads: ["PRRT_a"], errors: [] });
    expect(sends()).toHaveLength(2);
  });
});

const sends = () => operations().filter((name) => name === "RestReply");
