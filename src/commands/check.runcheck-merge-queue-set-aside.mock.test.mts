import { describe, it, expect } from "vitest";
import {
  registerHooks,
  BASE_OPTS,
  defaultConfig,
  mockLoadConfig,
  annotationBatch,
  makeBatchData,
  makeCheck,
  mockFetchCheckRunAnnotationsBatch,
  mockFetchPrBatch,
  mockGetMergeableState,
} from "../../test-helpers/commands/check.test-support.mts";
import { EMPTY_BRANCH_RULES } from "../github/batch-parsers-rules.mts";
import { runCheck } from "./check.mts";
import type { CheckRun } from "../types.mts";

registerHooks();

const removalAt = 1_700_000_000;
const removal = {
  reason: "failed_checks",
  createdAtUnix: removalAt,
  beforeCommitOid: "queue-commit",
  beforeCommitParentOids: ["base-tip", "pr-head"],
};
const queueCheck: CheckRun & { logExcerpt?: string } = {
  name: "CI / tests",
  status: "COMPLETED",
  conclusion: "FAILURE",
  detailsUrl: "https://github.com/owner/repo/actions/runs/7",
  event: "merge_group",
  scope: "merge_group",
  commitOid: "queue-commit",
  runId: "7",
  logExcerpt: "provider unavailable",
};
const onTip = { createdAtUnix: removalAt, parentOids: ["base-tip", "pr-head"] };

function batch(overrides: Record<string, unknown> = {}) {
  return makeBatchData({
    headRefOid: "pr-head",
    headPushedAtUnix: removalAt - 1_000,
    baseTipOid: "base-tip",
    isMergeQueueEnabled: true,
    latestMergeQueueRemoval: removal,
    mergeQueueRemovalHistory: [onTip],
    removedMergeQueueChecks: [queueCheck],
    ...overrides,
  });
}

async function check(
  overrides: Record<string, unknown> = {},
  opts: Parameters<typeof runCheck>[0] = BASE_OPTS,
) {
  mockFetchPrBatch.mockResolvedValue({ data: batch(overrides) });
  return runCheck(opts);
}

describe("runCheck — first removal on the current base tip", () => {
  it("sets the failed queue check aside, so the removal does not block readiness", async () => {
    const report = await check();

    expect(report.removedQueueChecks?.map((c) => c.name)).toEqual(["CI / tests"]);
    expect(report.removedQueueChecks?.[0]?.logExcerpt).toBe("provider unavailable");
    expect(report.checks.failing).toEqual([]);
    expect(report.status).not.toBe("FAILING");
  });

  it.each([false, true])(
    "supersedes an older required cancellation (ignored: %s)",
    async (ignored) => {
      if (ignored) mockLoadConfig.mockReturnValue(defaultConfig({ checks: { ignore: ["ci"] } }));
      const ci = makeCheck({
        name: "ci",
        workflowId: "42",
        startedAtUnix: 100,
        completedAtUnix: 110,
      });
      const report = await check({
        mergeStateStatus: "UNSTABLE",
        branchRules: { ...EMPTY_BRANCH_RULES, requiredStatusCheckContexts: ["ci"] },
        checks: [
          { ...ci, runId: "100", conclusion: "CANCELLED" },
          { ...ci, runId: "200", conclusion: "SUCCESS" },
          { ...ci, name: "optional", runId: "300", conclusion: "FAILURE" },
        ],
      });
      expect(report.removedQueueChecks).toHaveLength(1);
    },
  );

  it("keeps the failure blocking on a second removal of the head on the same tip", async () => {
    const report = await check({
      mergeQueueRemovalHistory: [{ ...onTip, createdAtUnix: removalAt - 500 }, onTip],
    });

    expect(report.removedQueueChecks).toBeUndefined();
    expect(report.checks.failing.map((c) => c.name)).toEqual(["CI / tests"]);
    expect(report.status).toBe("FAILING");
  });

  it("counts only the removal on this tip when an earlier one sat on an older tip", async () => {
    const report = await check({
      mergeQueueRemovalHistory: [
        { createdAtUnix: removalAt - 500, parentOids: ["old-tip", "pr-head"] },
        onTip,
      ],
    });

    expect(report.removedQueueChecks).toHaveLength(1);
  });

  it.each([
    ["an unknown head arrival", { headPushedAtUnix: undefined, activity: undefined }],
    ["an unread removal history", { mergeQueueRemovalHistory: undefined }],
    ["an incomplete removal history", { mergeQueueRemovalHistoryIncomplete: true }],
    [
      "an earlier removal with unknown parents",
      { mergeQueueRemovalHistory: [{ createdAtUnix: removalAt - 500 }, onTip] },
    ],
    ["a base that moved", { baseTipOid: "newer-tip" }],
    ["a base tip that is unknown", { baseTipOid: undefined }],
    ["a person's dequeue", { latestMergeQueueRemoval: { ...removal, reason: "manual" } }],
    ["a merge conflict", { mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }],
    ["a branch GitHub reports BEHIND", { mergeStateStatus: "BEHIND" }],
    ["a PR GitHub reports BLOCKED (a missing approval)", { mergeStateStatus: "BLOCKED" }],
    ["a base that no longer uses the merge queue", { isMergeQueueEnabled: false }],
    [
      "a queue commit without an id",
      { latestMergeQueueRemoval: { ...removal, beforeCommitOid: undefined } },
    ],
    [
      "a paused approval gate",
      { removedMergeQueueChecks: [{ ...queueCheck, conclusion: "ACTION_REQUIRED" }] },
    ],
    [
      "a failure without a log or a provider link",
      { removedMergeQueueChecks: [{ ...queueCheck, logExcerpt: undefined }] },
    ],
    [
      "no failed queue check",
      { removedMergeQueueChecks: [{ ...queueCheck, conclusion: "SUCCESS" }] },
    ],
  ])("keeps the ordinary ejection triage for %s", async (_name, overrides) => {
    const report = await check(overrides);

    expect(report.removedQueueChecks).toBeUndefined();
  });

  it("does not set anything aside when triage is skipped", async () => {
    const report = await check({}, { ...BASE_OPTS, skipTriage: true });

    expect(report.removedQueueChecks).toBeUndefined();
  });

  it("reads again with the failure blocking when the READY refresh finds the branch BEHIND", async () => {
    mockGetMergeableState.mockResolvedValue({ mergeable: "MERGEABLE", mergeStateStatus: "BEHIND" });

    const report = await check();

    expect(report.removedQueueChecks).toBeUndefined();
    expect(report.checks.failing.map((c) => c.name)).toEqual(["CI / tests"]);
    expect(report.status).toBe("FAILING");
  });

  it("keeps the annotations of every set-aside check", async () => {
    mockFetchCheckRunAnnotationsBatch.mockResolvedValue(
      annotationBatch("CR_sibling", [
        {
          id: "check_annotation_1",
          path: "src/a.mts",
          startLine: 3,
          endLine: 3,
          level: "FAILURE",
          message: "Expected a number",
        },
      ]),
    );
    const sibling = {
      ...queueCheck,
      id: "CR_sibling",
      name: "CI / lint",
      runId: null,
      logExcerpt: undefined,
      hasAnnotations: true,
      annotationCount: 1,
    };

    const report = await check({ removedMergeQueueChecks: [queueCheck, sibling] });

    expect(report.removedQueueChecks?.map((c) => c.name)).toEqual(["CI / tests", "CI / lint"]);
    expect(report.removedQueueChecks?.[1]?.annotations).toEqual([
      expect.objectContaining({ id: "check_annotation_1" }),
    ]);
    expect(report.checks.failing).toEqual([]);
  });
});
