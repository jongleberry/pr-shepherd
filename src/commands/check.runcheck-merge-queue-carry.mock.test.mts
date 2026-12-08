import { describe, it, expect } from "vitest";
import {
  registerHooks,
  BASE_OPTS,
  makeBatchData,
  mockFetchPrBatch,
  mockGetMergeableState,
} from "../../test-helpers/commands/check.test-support.mts";
import { runCheck } from "./check.mts";
import type { CheckRun } from "../types.mts";

registerHooks();

const removalAt = 1_700_000_000;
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

function batch(overrides: Record<string, unknown> = {}) {
  return makeBatchData({
    headRefOid: "pr-head",
    headPushedAtUnix: removalAt - 1_000,
    baseTipOid: "base-tip",
    isMergeQueueEnabled: true,
    latestMergeQueueRemoval: {
      reason: "failed_checks",
      createdAtUnix: removalAt,
      beforeCommitOid: "queue-commit",
      beforeCommitParentOids: ["base-tip", "pr-head"],
    },
    mergeQueueRemovalHistory: [{ createdAtUnix: removalAt, parentOids: ["base-tip", "pr-head"] }],
    removedMergeQueueChecks: [queueCheck],
    ...overrides,
  });
}

describe("runCheck — READY refresh after a set-aside removal", () => {
  it("keeps the conflict the READY refresh found when the second read still says CLEAN", async () => {
    mockGetMergeableState.mockResolvedValue({
      mergeable: "CONFLICTING",
      mergeStateStatus: "DIRTY",
    });

    mockFetchPrBatch.mockResolvedValue({ data: batch() });
    const report = await runCheck(BASE_OPTS);

    expect([report.removedQueueChecks, report.mergeStatus.status]).toEqual([
      undefined,
      "CONFLICTS",
    ]);
    expect(report.checks.failing.map((c) => c.name)).toEqual(["CI / tests"]);
    expect(mockGetMergeableState).toHaveBeenCalledTimes(1);
  });

  it("drops the carried merge state when the second read sees a different base tip", async () => {
    mockGetMergeableState.mockResolvedValue({
      mergeable: "CONFLICTING",
      mergeStateStatus: "DIRTY",
    });
    mockFetchPrBatch
      .mockResolvedValueOnce({ data: batch() })
      .mockResolvedValueOnce({ data: batch({ baseTipOid: "newer-tip" }) });

    const report = await runCheck(BASE_OPTS);

    expect(report.mergeStatus.status).not.toBe("CONFLICTS");
    expect(report.removedQueueChecks).toBeUndefined();
  });
});
