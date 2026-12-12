import { describe, it, expect, vi } from "vitest";

// Issue 967: a recorded reply that is stranded and still the thread's last comment is found by
// both the recovered-record check and the `--adopt-existing-replies` scan. It is listed once.
const { stranded } = vi.hoisted(() => ({ stranded: [{ threadId: "t-1", commentId: "PRRC_old" }] }));
vi.mock("./existing-reply-scan.mts", () => ({
  findExistingReplies: vi.fn().mockResolvedValue({ found: [], inDraft: [], stranded }),
}));
vi.mock("./uncertain-replies.mts", async (original) => ({
  ...(await original<typeof import("./uncertain-replies.mts")>()),
  assertReplyOutcomeKnown: vi.fn().mockResolvedValue({ adopted: [], inDraft: [], stranded }),
}));

import { registerHooks, REPO } from "../../test-helpers/comments/resolve.test-support.mts";
import { applyResolveOptions } from "./resolve.mts";

registerHooks();

describe("a stranded reply found twice", () => {
  it("is listed once, with one delete step", async () => {
    const result = await applyResolveOptions(1, REPO, {
      replyThreadIds: ["t-1"],
      dismissMessage: "Addressed.",
      adoptExistingReplies: true,
    });

    expect(result.strandedReplies).toEqual(stranded);
    expect(result.instructions?.filter((step) => step.includes("PRRC_old"))).toHaveLength(1);
  });
});
