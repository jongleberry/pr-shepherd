import { describe, expect, it } from "vitest";
import {
  makeOpts,
  makeReport,
  markCheckFollowUpInvestigated,
  mockReadCheckFollowUp,
  mockRunCheck,
  mockWriteCheckFollowUp,
  registerIterateHooks,
} from "../../test-helpers/commands/iterate-test-support.mts";
import { toAgentChecks } from "../reporters/agent.mts";
import { runIterate } from "./iterate/index.mts";
import {
  buildRemovedQueueRecovery,
  buildStackQueueRemovalAcknowledgment,
} from "./iterate/merge.mts";

registerIterateHooks();

type Failing = ReturnType<typeof makeReport>["checks"]["failing"][number];

function mergeGroupCheck(overrides: Partial<Failing>): Failing {
  return {
    name: "tests",
    status: "COMPLETED",
    conclusion: "FAILURE",
    detailsUrl: "https://github.com/owner/repo/actions/runs/123",
    event: "merge_group",
    runId: "123",
    runAttempt: 1,
    workflowName: "CI",
    category: "failing",
    scope: "merge_group",
    commitOid: "queue-commit",
    ...overrides,
  };
}

function ejectedReport(failing: Failing[]) {
  return makeReport({
    status: "FAILING",
    headSha: "abc123",
    mergeQueue: {
      enabled: true,
      inQueue: false,
      latestRemoval: {
        reason: "failed_checks",
        createdAtUnix: 1_700_000_000,
        beforeCommitOid: "queue-commit",
      },
    },
    checks: {
      passing: [],
      failing,
      inProgress: [],
      skipped: [],
      filtered: [],
      filteredNames: [],
      blockedByFilteredCheck: false,
    },
  });
}

describe("merge-group ejection with evidence-free rollup and cancelled checks", () => {
  it("prints the requeue step instead of escalating, even after the investigation tick", async () => {
    const report = ejectedReport([
      mergeGroupCheck({ name: "explain-analyze", logExcerpt: "EXPLAIN plan gate flaked" }),
      mergeGroupCheck({ name: "backend", runId: "124" }),
      mergeGroupCheck({ name: "cancel-test", runId: "125", conclusion: "CANCELLED" }),
    ]);
    mockRunCheck.mockResolvedValue(report);

    const first = await runIterate(makeOpts({ merge: true }));
    expect(first.action).toBe("triage");
    if (first.action !== "triage") return;
    expect(first.triage.requeue).toBeDefined();

    markCheckFollowUpInvestigated(report);
    const second = await runIterate(makeOpts({ merge: true }));
    expect(second.action).toBe("triage");
    if (second.action !== "triage") return;
    expect(second.triage.requeue).toBeDefined();
  });

  it("keeps the requeue on an unchanged tick with the marker the first tick persisted", async () => {
    const report = ejectedReport([
      mergeGroupCheck({ name: "explain-analyze", logExcerpt: "EXPLAIN plan gate flaked" }),
      mergeGroupCheck({ name: "backend", runId: "124" }),
      mergeGroupCheck({ name: "cancel-test", runId: "125", conclusion: "CANCELLED" }),
    ]);
    mockRunCheck.mockResolvedValue(report);

    const first = await runIterate(makeOpts({ merge: true }));
    expect(first.action).toBe("triage");
    if (first.action !== "triage") return;
    expect(first.triage.requeue).toBeDefined();

    // Replay exactly what production persisted, not a marker built from every failing check.
    const persisted = mockWriteCheckFollowUp.mock.calls.at(-1)?.[1];
    mockReadCheckFollowUp.mockResolvedValue(persisted);
    const second = await runIterate(makeOpts({ merge: true }));

    expect(second.action).toBe("triage");
    if (second.action !== "triage") return;
    expect(second.triage.requeue).toBeDefined();
  });

  it("keeps the stack acknowledgment on an unchanged tick with the persisted marker", async () => {
    const report = ejectedReport([
      mergeGroupCheck({ name: "explain-analyze", logExcerpt: "EXPLAIN plan gate flaked" }),
      mergeGroupCheck({ name: "backend", runId: "124" }),
      mergeGroupCheck({ name: "cancel-test", runId: "125", conclusion: "CANCELLED" }),
    ]);
    report.mergeStatus = {
      ...report.mergeStatus,
      mergeRequirements: {
        ...report.mergeStatus.mergeRequirements,
        stack: { number: 7, size: 2, position: 2, baseRefName: "main" },
      },
    } as typeof report.mergeStatus;
    mockRunCheck.mockResolvedValue(report);

    const first = await runIterate(makeOpts({ merge: true }));
    expect(first.action).toBe("triage");
    if (first.action !== "triage") return;
    expect(first.triage.queueRemovalAcknowledgment).toBeDefined();

    mockReadCheckFollowUp.mockResolvedValue(mockWriteCheckFollowUp.mock.calls.at(-1)?.[1]);
    const second = await runIterate(makeOpts({ merge: true }));

    expect(second.action).toBe("triage");
    if (second.action !== "triage") return;
    expect(second.triage.queueRemovalAcknowledgment).toBeDefined();
  });

  it("still escalates an approval-required check on the removed queue commit", async () => {
    const report = ejectedReport([
      mergeGroupCheck({ name: "explain-analyze", logExcerpt: "EXPLAIN plan gate flaked" }),
      mergeGroupCheck({ name: "deploy-gate", runId: "126", conclusion: "ACTION_REQUIRED" }),
    ]);
    mockRunCheck.mockResolvedValue(report);

    const result = await runIterate(makeOpts({ merge: true }));

    expect(result.action).toBe("escalate");
    if (result.action !== "escalate") return;
    expect(result.escalate.triggers).toContain("check-follow-up-unavailable");
  });

  it("offers no requeue or stack acknowledgment while an approval-required check is on the removed commit", () => {
    const evidenced = mergeGroupCheck({
      name: "explain-analyze",
      logExcerpt: "EXPLAIN plan gate flaked",
    });
    const gate = mergeGroupCheck({
      name: "deploy-gate",
      runId: "126",
      conclusion: "ACTION_REQUIRED",
    });
    const stackReport = (failing: Failing[]) => {
      const report = ejectedReport(failing);
      report.mergeStatus = {
        ...report.mergeStatus,
        mergeRequirements: {
          ...report.mergeStatus.mergeRequirements,
          stack: { number: 7, size: 2, position: 2, baseRefName: "main" },
        },
      } as typeof report.mergeStatus;
      return report;
    };
    const checksOf = (report: ReturnType<typeof ejectedReport>) =>
      toAgentChecks(report.checks.failing);

    const plain = ejectedReport([evidenced]);
    expect(buildRemovedQueueRecovery(plain, checksOf(plain), true)).toBeDefined();
    const stack = stackReport([evidenced]);
    expect(buildStackQueueRemovalAcknowledgment(stack, checksOf(stack))).toBeDefined();

    const gated = ejectedReport([evidenced, gate]);
    expect(buildRemovedQueueRecovery(gated, checksOf(gated), true)).toBeUndefined();
    const gatedStack = stackReport([evidenced, gate]);
    expect(buildStackQueueRemovalAcknowledgment(gatedStack, checksOf(gatedStack))).toBeUndefined();
  });

  it("still escalates when every merge-group failure lacks evidence", async () => {
    const report = ejectedReport([
      mergeGroupCheck({ name: "backend" }),
      mergeGroupCheck({ name: "cancel-test", runId: "125", conclusion: "CANCELLED" }),
    ]);
    mockRunCheck.mockResolvedValue(report);

    await runIterate(makeOpts({ merge: true }));
    markCheckFollowUpInvestigated(report);
    const result = await runIterate(makeOpts({ merge: true }));

    expect(result.action).toBe("escalate");
    if (result.action !== "escalate") return;
    expect(result.escalate.triggers).toContain("check-follow-up-unavailable");
  });
});
