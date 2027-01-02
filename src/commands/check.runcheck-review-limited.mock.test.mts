import { describe, expect, it } from "vitest";
import notices from "../classify/standard/__fixtures__/notices.json" with { type: "json" };
import {
  registerHooks,
  BASE_OPTS,
  makeBatchData,
  makeCheck,
  mockFetchPrBatch,
} from "../../test-helpers/commands/check.test-support.mts";
import { EMPTY_BRANCH_RULES } from "../github/batch-parsers-rules.mts";
import type { BatchPrData } from "../types.mts";
import { runCheck } from "./check.mts";

registerHooks();

const notice = (name: string) => notices.find((fixture) => fixture.name === name)!.body;

function mockPr(noticeName: string, required: string[], extra: Partial<BatchPrData> = {}): void {
  mockFetchPrBatch.mockResolvedValue({
    data: makeBatchData({
      mergeStateStatus: "UNSTABLE",
      branchRules: { ...EMPTY_BRANCH_RULES, requiredStatusCheckContexts: required },
      checks: [
        makeCheck({ name: "test" }),
        makeCheck({
          name: "CodeRabbit",
          status: "QUEUED",
          conclusion: null,
          event: null,
          category: "in_progress",
        }),
      ],
      comments: [
        {
          id: "IC_1",
          isMinimized: true,
          author: "coderabbitai",
          authorType: "Bot",
          body: notice(noticeName),
          url: "",
          createdAtUnix: 1,
        },
      ],
      ...extra,
    }),
  });
}

describe("runCheck — CodeRabbit queued behind its review limit (issue 1046)", () => {
  it("is ready under the limit notice and names the check", async () => {
    mockPr("coderabbit-rate-limit", ["test"]);
    const report = await runCheck(BASE_OPTS);
    expect(report.status).toBe("READY");
    expect(report.checks.inProgress).toEqual([]);
    expect(report.checks.reviewLimitedNames).toEqual(["CodeRabbit"]);
  });

  it.each([
    ["a review is in progress", "coderabbit-review-progress", ["test"], {}],
    ["the check is required", "coderabbit-rate-limit", ["test", "CodeRabbit"], {}],
    [
      "the required checks are not fully known",
      "coderabbit-rate-limit",
      ["test"],
      { requiredContextsIncomplete: true as const },
    ],
  ])("waits when %s", async (_name, noticeName, required, extra) => {
    mockPr(noticeName, required, extra);
    const report = await runCheck(BASE_OPTS);
    expect(report.status).toBe("IN_PROGRESS");
    expect(report.checks.inProgress.map((check) => check.name)).toEqual(["CodeRabbit"]);
    expect(report.checks.reviewLimitedNames).toBeUndefined();
  });
});
