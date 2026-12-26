import { describe, expect, it } from "vitest";
import type { CheckRun } from "../types.mts";
import { classifyChecks, getCiVerdict } from "./classify.mts";

function check(overrides: Partial<CheckRun>): CheckRun {
  return {
    name: "Tests Gate",
    status: "COMPLETED",
    conclusion: "SUCCESS",
    detailsUrl: "https://github.test/actions/runs/200",
    event: "pull_request",
    runId: "200",
    workflowId: "42",
    workflowName: "Tests",
    ...overrides,
  };
}

/** The `if: always()` gate of the cancelled run 100, and the sibling job that was cancelled. */
const oldGate = check({ runId: "100", conclusion: "FAILURE" });
const oldLint = check({ runId: "100", conclusion: "CANCELLED", name: "lint" });
const running = { status: "IN_PROGRESS", conclusion: null } as const;

const category = (checks: CheckRun[], requiredContexts?: string[]) =>
  classifyChecks(checks, { ...(requiredContexts && { requiredContexts }) })[0]?.category;

describe("failed checks replaced by a newer run (#1026)", () => {
  it.each([undefined, ["Tests Gate"]])(
    "passes once the newer run passes the gate (required: %s)",
    (requiredContexts) => {
      const classified = classifyChecks(
        [oldGate, oldLint, check({}), check({ name: "lint" })],
        requiredContexts && { requiredContexts },
      );
      expect(getCiVerdict(classified)).toMatchObject({
        allPassed: true,
        supersededNames: ["Tests Gate", "lint"],
      });
    },
  );

  it.each(["FAILURE", "TIMED_OUT", "ACTION_REQUIRED"] as const)(
    "supersedes an older %s without a cancelled sibling",
    (conclusion) => {
      expect(category([check({ runId: "100", conclusion }), check({})])).toBe("superseded");
    },
  );

  it("waits while the newer check runs, and reports its own failure", () => {
    const pending = getCiVerdict(classifyChecks([oldGate, check(running)]));
    expect(pending).toMatchObject({ anyFailing: false, anyInProgress: true });
    const failed = classifyChecks([oldGate, check({ conclusion: "FAILURE" })]);
    expect(failed.map((c) => c.category)).toEqual(["superseded", "failing"]);
  });

  it.each([
    ["different name", { name: "other" }],
    ["different workflow", { workflowId: "43" }],
    ["different event", { event: "pull_request_target" }],
    ["different commit", { commitOid: "other" }],
    ["same run", { runId: "100" }],
    ["older run", { runId: "50" }],
    ["skipped", { conclusion: "SKIPPED" as const }],
    ["neutral", { conclusion: "NEUTRAL" as const }],
    ["cancelled", { conclusion: "CANCELLED" as const }],
  ])("keeps the failure when the other check is: %s", (_, override) => {
    expect(category([oldGate, check(override)])).toBe("failing");
  });

  it.each(["FAILURE", "ACTION_REQUIRED"] as const)(
    "keeps %s on a merge-queue commit as ejection evidence",
    (conclusion) => {
      const queue = { scope: "merge_group", commitOid: "queue" } as const;
      expect(category([check({ ...queue, runId: "100", conclusion }), check(queue)])).toBe(
        "failing",
      );
    },
  );

  it("does not lose the failure behind a cancelled run that a third run supersedes", () => {
    const classified = classifyChecks([
      oldGate,
      check({ runId: "150", conclusion: "CANCELLED" }),
      check({ name: "lint" }),
    ]);
    expect(classified.map((c) => c.category)).toEqual(["failing", "superseded", "passed"]);
  });
});

describe("gate of a cancelled run before the newer gate exists (#1026)", () => {
  it.each([undefined, ["Tests Gate"]])(
    "waits while the newer run is going (required: %s)",
    (requiredContexts) => {
      const checks = [oldGate, oldLint, check({ ...running, name: "unit" })];
      expect(category(checks, requiredContexts)).toBe("superseded");
      expect(getCiVerdict(classifyChecks(checks)).anyInProgress).toBe(true);
    },
  );

  it("waits for a required cancelled check the newer run has not created yet", () => {
    const checks = [oldLint, check({ ...running, name: "unit" })];
    expect(category(checks, ["lint"])).toBe("superseded");
    expect(category([oldLint, check({ name: "unit" })], ["lint"])).toBe("failing");
  });

  it("counts the failure again when the newer run ends without the gate", () => {
    expect(category([oldGate, oldLint, check({ name: "unit" })])).toBe("failing");
  });

  it("keeps a failure of a run that was not cancelled", () => {
    expect(category([oldGate, check({ ...running, name: "unit" })])).toBe("failing");
  });
});
