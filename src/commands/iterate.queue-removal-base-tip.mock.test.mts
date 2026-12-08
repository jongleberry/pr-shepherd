import { describe, expect, it } from "vitest";
import { formatIterateResult } from "../cli/iterate-formatter.mts";
import {
  makeOpts,
  makeReport,
  mockRunCheck,
  registerIterateHooks,
} from "../../test-helpers/commands/iterate-test-support.mts";
import { runIterate } from "./iterate/index.mts";

registerIterateHooks();

function failedQueueReport(onBaseTip: boolean) {
  return makeReport({
    status: "FAILING",
    headSha: "abc123",
    mergeQueue: {
      enabled: true,
      inQueue: false,
      ...(onBaseTip && { removalOnBaseTip: true as const }),
      latestRemoval: {
        reason: "failed_checks",
        actor: "github-merge-queue",
        createdAtUnix: 1_700_000_000,
        beforeCommitOid: "queue-commit",
        beforeCommitParentOids: ["base-tip", "abc123"],
      },
    },
    checks: {
      passing: [],
      failing: [
        {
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
          logExcerpt: "HTTP 529",
        },
      ],
      inProgress: [],
      skipped: [],
      filtered: [],
      filteredNames: [],
      blockedByFilteredCheck: false,
    },
  });
}

describe("queue removal on the current base tip", () => {
  it("prints the requeue command and demands no branch update", async () => {
    mockRunCheck.mockResolvedValue(failedQueueReport(true));

    const result = await runIterate(makeOpts({ merge: true }));

    expect(result.action).toBe("triage");
    if (result.action !== "triage") return;
    expect(result.triage.requeue).toBeDefined();
    const text = formatIterateResult(result);
    expect(text).toContain("- requeue:");
    expect(text).toContain("queue commit on current base tip");
    expect(text).toContain("no branch update is needed or possible");
    expect(text).toContain("Run `requeue:` only if the failing job shows the failure does not");
    expect(text).not.toContain("onto the latest base");
    expect(text).not.toContain("merge the latest base");
    expect(JSON.stringify(result)).toContain('"removalOnBaseTip":true');
  });

  it("still requires the update, and says why, when the base moved", async () => {
    mockRunCheck.mockResolvedValue(failedQueueReport(false));

    const result = await runIterate(makeOpts({ merge: true }));

    expect(result.action).toBe("triage");
    if (result.action !== "triage") return;
    expect(result.triage.requeue).toBeDefined();
    const text = formatIterateResult(result);
    expect(text).toContain("Rebase the PR head onto the latest base first.");
    expect(text).toContain("if the head already contains the base tip, it is satisfied");
    expect(text).not.toContain("no branch update is needed or possible");
    expect(text).not.toContain("queue commit on current base tip");
  });
});
