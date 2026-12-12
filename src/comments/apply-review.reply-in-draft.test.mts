import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HEAD,
  applyReview,
  harness,
  key,
  operations,
} from "../../test-helpers/comments/apply-review-preflight.test-support.mts";
import { _resetLogState, getLogFilePath, initLog } from "../log/log-file.mts";
import { viaGraphqlFallback } from "../../test-helpers/comments/graphql-reply-fallback.mts";

// An uncertain reply now comes only from the GraphQL fallback (issue 967): each test seeds one by
// sending its first, failing call through it.
vi.mock("./rest-first-replies.mts", { spy: true });

/** Every reply sent, through either API. */
const sends = () => operations().filter((name) => name === "BulkApply" || name === "RestReply");

// Issue 948: a reply Shepherd would count as delivered can sit in this login's pending review,
// which only this login can see. Without a preflight count, the comment's own state must stop
// the batch before a resolve goes out.
describe("apply review with an earlier reply in this login's draft", () => {
  it("stops before the resolve when the reply it would adopt is pending", async () => {
    await harness({ failPreflight: true, replied: true, replyState: "PENDING" });

    const result = await applyReview(["PRRT_a"], HEAD, true, ["PRRT_a"]);

    expect(operations()).not.toContain("BulkApply");
    expect(result).toMatchObject({
      pendingReview: true,
      repliedThreads: [],
      resolvedThreads: [],
      unrepliedThreads: ["PRRT_a"],
      unresolvedThreads: ["PRRT_a"],
    });
  });

  // Issue 947: a recovered reply that sat in a draft is checked again on each run, so a
  // discarded draft gets the reply sent again instead of reported as replied.
  it("stops while the recovered reply is in a draft, and resends it once the draft is gone", async () => {
    const fixture = await harness({ failMutation: true });
    await viaGraphqlFallback(() => applyReview(["PRRT_a"], HEAD));
    fixture.failMutation = false;

    fixture.replyState = "PENDING";
    fixture.failPreflight = true;
    const inDraft = await applyReview(["PRRT_a"], HEAD);
    expect(inDraft).toMatchObject({ pendingReview: true, repliedThreads: [] });
    expect(sends()).toHaveLength(1);

    // The user discards the draft, which deletes the reply.
    fixture.replied = false;
    delete fixture.replyState;
    fixture.failPreflight = false;
    const resent = await applyReview(["PRRT_a"], HEAD);
    expect(resent).toMatchObject({ repliedThreads: ["PRRT_a"], errors: [] });
    expect(sends()).toHaveLength(2);
  });

  it("keeps a published recovered reply adopted when its evidence cannot be read", async () => {
    const fixture = await harness({ failMutation: true });
    await viaGraphqlFallback(() => applyReview(["PRRT_a"], HEAD));
    fixture.failMutation = false;
    await applyReview(["PRRT_a"], HEAD);

    fixture.failRecovery = true;
    const retried = await applyReview(["PRRT_a"], HEAD);
    expect(retried).toMatchObject({ repliedThreads: ["PRRT_a"], errors: [] });
    expect(sends()).toHaveLength(1);
  });

  it("holds every other operation in the batch while a recovered reply is in a draft", async () => {
    const fixture = await harness({ failMutation: true });
    await viaGraphqlFallback(() => applyReview(["PRRT_a"], HEAD));
    fixture.failMutation = false;
    fixture.replyState = "PENDING";

    const held = await applyReview(["PRRT_a"], HEAD, true, ["PRRT_a"], {
      minimizeCommentIds: ["IC_a"],
      dismissReviewIds: ["PRR_a"],
    });
    expect(held).toMatchObject({ repliedThreads: [], resolvedThreads: [] });
    expect(JSON.stringify(held)).toContain("IC_a");
    expect(JSON.stringify(held)).toContain("PRR_a");
    expect(sends()).toHaveLength(1);
  });

  it("keeps a recovered reply the user edited, and does not post it again", async () => {
    const fixture = await harness({ failMutation: true });
    await viaGraphqlFallback(() => applyReview(["PRRT_a"], HEAD));
    fixture.failMutation = false;
    await expect(applyReview(["PRRT_a"], HEAD)).resolves.toMatchObject({
      repliedThreads: ["PRRT_a"],
    });

    // The user edits the published reply; its comment ID stays.
    fixture.replyBody = "Fixed, with a follow-up.";
    const retried = await applyReview(["PRRT_a"], HEAD);
    expect(retried).toMatchObject({ repliedThreads: ["PRRT_a"], errors: [] });
    expect(sends()).toHaveLength(1);
  });
});

describe("the debug log", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    _resetLogState();
  });

  it("keeps the bodies of comment reads made with this login's token out of the log", async () => {
    vi.stubEnv("PR_SHEPHERD_LOG_DISABLED", "0");
    vi.stubEnv("CI", "");
    _resetLogState();
    await initLog({ owner: key.owner, repo: key.repo });
    await harness({ threads: { PRRT_a: 1, PRRT_long: 150 } });

    await applyReview(["PRRT_a", "PRRT_long"]);

    expect(operations()).toEqual(
      expect.arrayContaining([
        "ApplyReviewPreflight",
        "ReplyThreadTranscripts",
        "ReplyThreadComments",
        "ReplyRecoveryEvidence",
      ]),
    );
    const log = await readFile(getLogFilePath({ owner: key.owner, repo: key.repo }), "utf8");
    expect(log).toContain("body not logged: it can hold this login's unpublished review comments");
    expect(log).not.toContain("feedback ");
  });

  // Issue 967: a recovered reply stranded outside any pending review can never be published.
  it("clears a recovered reply that is stranded, reports it, and sends the reply again", async () => {
    const fixture = await harness({ failMutation: true });
    await viaGraphqlFallback(() => applyReview(["PRRT_a"], HEAD));
    fixture.failMutation = false;

    fixture.replyState = "STRANDED";
    const resent = await applyReview(["PRRT_a"], HEAD);
    expect(resent).toMatchObject({
      repliedThreads: ["PRRT_a"],
      strandedReplies: [{ threadId: "PRRT_a", commentId: expect.any(String) }],
      errors: [],
    });
    expect(resent.pendingReview).toBeUndefined();
    expect(sends()).toHaveLength(2);

    // The stranded record was cleared: a later run with the same message is not held back.
    fixture.replied = false;
    delete fixture.replyState;
    const again = await applyReview(["PRRT_a"], HEAD);
    expect(again).toMatchObject({ repliedThreads: ["PRRT_a"], errors: [] });
    expect(sends()).toHaveLength(3);
  });
});
