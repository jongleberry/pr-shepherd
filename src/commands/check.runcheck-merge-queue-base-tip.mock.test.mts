import { describe, it, expect } from "vitest";
import {
  registerHooks,
  BASE_OPTS,
  makeBatchData,
  mockFetchPrBatch,
} from "../../test-helpers/commands/check.test-support.mts";
import { runCheck } from "./check.mts";

registerHooks();

const removal = {
  reason: "failed_checks",
  createdAtUnix: 1_700_000_000,
  beforeCommitOid: "queue-commit",
  beforeCommitParentOids: ["base-tip", "pr-head"],
};

function batch(overrides: Record<string, unknown>) {
  return makeBatchData({
    headRefOid: "pr-head",
    isMergeQueueEnabled: true,
    latestMergeQueueRemoval: removal,
    ...overrides,
  });
}

describe("runCheck — removal on the current base tip", () => {
  it("flags a removal whose queue commit was built on the live base tip", async () => {
    mockFetchPrBatch.mockResolvedValue({ data: batch({ baseTipOid: "base-tip" }) });

    const report = await runCheck(BASE_OPTS);

    expect(report.mergeQueue?.removalOnBaseTip).toBe(true);
  });

  it("does not flag it once the base moved", async () => {
    mockFetchPrBatch.mockResolvedValue({ data: batch({ baseTipOid: "newer-tip" }) });

    const report = await runCheck(BASE_OPTS);

    expect(report.mergeQueue?.removalOnBaseTip).toBeUndefined();
  });

  it("does not flag it when the base tip is unknown", async () => {
    mockFetchPrBatch.mockResolvedValue({ data: batch({ baseTipOid: undefined }) });

    const report = await runCheck(BASE_OPTS);

    expect(report.mergeQueue?.removalOnBaseTip).toBeUndefined();
  });

  it("does not flag a removal without recorded parents", async () => {
    mockFetchPrBatch.mockResolvedValue({
      data: batch({
        baseTipOid: "base-tip",
        latestMergeQueueRemoval: { ...removal, beforeCommitParentOids: undefined },
      }),
    });

    const report = await runCheck(BASE_OPTS);

    expect(report.mergeQueue?.removalOnBaseTip).toBeUndefined();
  });

  it("does not flag a removal a person made", async () => {
    mockFetchPrBatch.mockResolvedValue({
      data: batch({
        baseTipOid: "base-tip",
        latestMergeQueueRemoval: { ...removal, reason: "manual" },
      }),
    });

    const report = await runCheck(BASE_OPTS);

    expect(report.mergeQueue?.removalOnBaseTip).toBeUndefined();
  });
});
