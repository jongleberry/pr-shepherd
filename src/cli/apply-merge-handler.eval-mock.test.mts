import { describe, expect, it } from "vitest";
// @ts-expect-error The eval mock is plain JavaScript without types.
import { formatApplyMergeResult as evalFormat } from "../../evals/outcomes/scope-ticks.mjs";
import { formatApplyMergeResult } from "./apply-merge-handler.mts";

describe("outcome eval apply merge mock", () => {
  it("prints the same text as the real formatter for merged and failed results", () => {
    const merged = {
      pr: 42,
      repo: "owner/repo",
      status: "merged" as const,
      details: { message: "Pull request merged.", sha: "ba5e4200" },
    };
    const failed = {
      pr: 42,
      repo: "owner/repo",
      status: "failed" as const,
      details: {
        message: "Pull Request is not mergeable",
        expected_head_sha: "e333",
        merge_action: "direct_merge" as const,
        merge_method: "squash" as const,
      },
    };
    expect(evalFormat(merged)).toBe(formatApplyMergeResult(merged));
    expect(evalFormat(failed)).toBe(formatApplyMergeResult(failed));
  });
});
