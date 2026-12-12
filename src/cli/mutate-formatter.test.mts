import { describe, expect, it } from "vitest";
import { formatMutateResult } from "./mutate-formatter.mts";
import type { ResolveResult } from "../comments/resolve.mts";

function makeResult(overrides: Partial<ResolveResult> = {}): ResolveResult {
  return {
    repliedThreads: [],
    resolvedThreads: [],
    minimizedComments: [],
    dismissedReviews: [],
    errors: [],
    ...overrides,
  };
}

describe("formatMutateResult", () => {
  it("renders nothing when no mutations occurred", () => {
    expect(formatMutateResult(makeResult())).toBe("");
  });

  it("lists each stranded reply; the delete commands come as numbered instructions", () => {
    const output = formatMutateResult(
      makeResult({
        strandedReplies: [{ threadId: "PRRT_a", commentId: "PRRC_x" }],
        instructions: ["Optional: delete it."],
      }),
    );

    expect(output).toBe(
      [
        "Stranded replies (pending outside any pending review: only this login sees them, and nothing can publish them):",
        "  - thread `PRRT_a`: comment `PRRC_x`",
        "## Instructions",
        "",
        "1. Optional: delete it.",
      ].join("\n"),
    );
  });

  it("renders successful mutation ids", () => {
    const output = formatMutateResult(
      makeResult({
        repliedThreads: ["thread-1"],
        resolvedThreads: ["thread-2"],
        minimizedComments: ["comment-1"],
        dismissedReviews: ["review-1"],
      }),
    );

    expect(output).toContain("Replied to threads: thread-1");
    expect(output).toContain("Resolved threads: thread-2");
    expect(output).toContain("Minimized comments: comment-1");
    expect(output).toContain("Dismissed reviews: review-1");
  });

  it("renders rate limit details, pending ids, and non-rate-limit errors", () => {
    const output = formatMutateResult(
      makeResult({
        errors: ["rate limit: secondary limit", "thread-1: reply returned null"],
        rateLimit: {
          message: "secondary limit",
          retryAfterSeconds: 60,
          remaining: 0,
          limit: 5000,
          resetAt: 1_700_000_000,
        },
        unrepliedThreads: ["thread-1"],
        unresolvedThreads: ["thread-2"],
        unminimizedComments: ["comment-1"],
        undismissedReviews: ["review-1"],
      }),
    );

    expect(output).toContain(
      "Stopped: GitHub rate limit hit — secondary limit (retry after 60s, remaining 0/5000, reset at 2023-11-14T22:13:20.000Z)",
    );
    expect(output).toContain("Not replied due to rate limit: thread-1");
    expect(output).toContain("Not resolved due to rate limit: thread-2");
    expect(output).toContain("Not minimized due to rate limit: comment-1");
    expect(output).toContain("Not dismissed due to rate limit: review-1");
    expect(output).toContain("Errors:\n  thread-1: reply returned null");
    expect(output).not.toContain("rate limit: secondary limit");
  });

  it("renders rate limit messages without optional details", () => {
    expect(
      formatMutateResult(
        makeResult({
          rateLimit: { message: "secondary limit" },
        }),
      ),
    ).toBe("Stopped: GitHub rate limit hit — secondary limit");
  });

  it("renders a session refusal with successful and pending IDs plus retry instructions", () => {
    const output = formatMutateResult(
      makeResult({
        repliedThreads: ["thread-1"],
        sessionRefusal: "proxy refusal details",
        instructions: [
          "Restore GitHub access for this session using the proxy instructions above.",
          "Retry only the pending IDs listed above.",
        ],
        unrepliedThreads: ["thread-2"],
        unresolvedThreads: ["thread-3"],
      }),
    );

    expect(output).toContain("Replied to threads: thread-1");
    expect(output).toContain("Stopped: GitHub session access refused — proxy refusal details");
    expect(output).toContain("Not replied due to session access: thread-2");
    expect(output).toContain("Not resolved due to session access: thread-3");
    expect(output).toContain(
      "## Instructions\n\n1. Restore GitHub access for this session using the proxy instructions above.\n2. Retry only the pending IDs listed above.",
    );
    expect(output).not.toContain("due to rate limit");
  });

  it("renders a pending-review stop with the IDs it left pending", () => {
    const output = formatMutateResult(
      makeResult({ pendingReview: true, unrepliedThreads: ["thread-1"] }),
    );

    expect(output).toContain("Stopped: this login holds a pending review on this PR");
    expect(output).toContain("Not replied due to a pending review: thread-1");
  });

  it("renders a reply-lock stop with the IDs it left pending", () => {
    const output = formatMutateResult(
      makeResult({ replyLockBusy: true, unrepliedThreads: ["thread-1"] }),
    );

    expect(output).toContain(
      "Stopped: another `apply review` with replies on this PR is still running",
    );
    expect(output).toContain("Not replied due to another apply review call: thread-1");
    expect(output).not.toContain("earlier error");
  });

  it("does not label non-rate-limit pending ids as rate limited", () => {
    const output = formatMutateResult(
      makeResult({
        errors: ["thread-1: GitHub GraphQL request failed: 502"],
        unrepliedThreads: ["thread-2"],
      }),
    );
    expect(output).toContain("Not replied due to an earlier error: thread-2");
    expect(output).not.toContain("rate limit");
  });
});
