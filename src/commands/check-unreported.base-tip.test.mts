import { describe, expect, it, vi } from "vitest";
import type { ShepherdReport } from "../types.mts";

vi.mock("../github/merge-target-rules.mts", () => ({
  loadMergeTargetStatus: vi.fn(),
  loadBaseBehindBy: vi.fn(),
}));

import { refreshCachedUnreported } from "./check-unreported.mts";

const repo = { owner: "acme", name: "widgets" };

function cachedReport(): ShepherdReport {
  return {
    pr: 622,
    repo: "acme/widgets",
    baseBranch: "main",
    headRefName: "feature",
    headSha: "b".repeat(40),
    status: "FAILING",
    checks: {
      passing: [],
      failing: [],
      inProgress: [],
      skipped: [],
      filtered: [],
      filteredNames: [],
      blockedByFilteredCheck: false,
    },
    mergeStatus: {
      status: "BLOCKED",
      state: "OPEN",
      isDraft: false,
      mergeable: "MERGEABLE",
      reviewDecision: null,
      blockingBotReviewInProgress: false,
      mergeStateStatus: "BLOCKED",
    },
    mergeQueue: {
      enabled: true,
      inQueue: false,
      removalOnBaseTip: true,
      latestRemoval: {
        reason: "failed_checks",
        createdAtUnix: 1,
        beforeCommitOid: "q",
        beforeCommitParentOids: ["tip", "head"],
      },
    },
  } as unknown as ShepherdReport;
}

describe("removalOnBaseTip on a reused report", () => {
  it("keeps the flag while the base tip is still a parent of the queue commit", async () => {
    const next = await refreshCachedUnreported(cachedReport(), repo, undefined, "tip");
    expect(next!.mergeQueue?.removalOnBaseTip).toBe(true);
  });

  it("drops the flag once the base moved", async () => {
    const next = await refreshCachedUnreported(cachedReport(), repo, undefined, "newer");
    expect(next!.mergeQueue?.removalOnBaseTip).toBeUndefined();
    expect(next!.mergeQueue?.latestRemoval?.beforeCommitOid).toBe("q");
  });

  it("drops the flag when the live base tip is unknown", async () => {
    const next = await refreshCachedUnreported(cachedReport(), repo);
    expect(next!.mergeQueue?.removalOnBaseTip).toBeUndefined();
  });
});
