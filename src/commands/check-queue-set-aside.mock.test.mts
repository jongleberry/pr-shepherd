import { expect, it } from "vitest";
import {
  defaultConfig,
  makeCheck,
  mockLoadConfig,
  registerHooks,
} from "../../test-helpers/commands/check.test-support.mts";
import { classifyChecks } from "../checks/classify.mts";
import { requeueChecksPassed } from "./check-queue-set-aside.mts";

registerHooks();

it.each([
  ["workflow", "COMPLETED", "FAILURE"],
  ["sibling", "IN_PROGRESS", null],
] as const)(
  "blocks an UNSTABLE requeue for a protected %s run when %s",
  (match, status, conclusion) => {
    mockLoadConfig.mockReturnValue(
      defaultConfig({ checks: { ignore: ["tests"], "never-ignore": ["protected"] } }),
    );
    const checks = classifyChecks([
      makeCheck({ name: match === "sibling" ? "protected" : "other", runId: "10" }),
      makeCheck({
        runId: "10",
        workflowName: match === "workflow" ? "Protected" : "CI",
        status,
        conclusion,
      }),
    ]);
    expect(requeueChecksPassed([], checks)).toBe(false);
  },
);

// #1036: only the older run has the sibling that `checks.never-ignore` matches, so the newer
// run's success is ignored and the ordinary verdict keeps the older failure.
it.each([
  ["protected", false],
  ["unmatched", true],
])("with never-ignore %s, an ignored newer success lets a requeue pass: %s", (pattern, passed) => {
  mockLoadConfig.mockReturnValue(
    defaultConfig({ checks: { ignore: ["tests", "required"], "never-ignore": [pattern] } }),
  );
  const run = { workflowId: "1", workflowName: "CI" };
  const checks = classifyChecks([
    makeCheck({ ...run, name: "protected", runId: "10" }),
    makeCheck({ ...run, runId: "10", conclusion: "FAILURE" }),
    makeCheck({ ...run, runId: "11" }),
    makeCheck({ ...run, name: "required", runId: "11" }),
  ]);
  expect(checks[1]?.category).toBe(passed ? "ignored" : "failing");
  expect(requeueChecksPassed(["required"], checks)).toBe(passed);
});

// Run 11's `required` was cancelled while run 12 has not created it yet, so the newest result
// of the context is the cancellation, not run 10's older success.
it.each([
  ["has not reported it", false, []],
  ["passed it", true, [makeCheck({ name: "required", runId: "12" })]],
])(
  "with a cancelled required check, a newer run that %s lets a requeue pass: %s",
  (_, passed, newer) => {
    const run = { workflowId: "1", workflowName: "CI" };
    const checks = classifyChecks(
      [
        makeCheck({ ...run, name: "required", runId: "10" }),
        makeCheck({ ...run, name: "required", runId: "11", conclusion: "CANCELLED" }),
        makeCheck({ ...run, name: "setup", runId: "12", status: "IN_PROGRESS", conclusion: null }),
        ...newer.map((check) => ({ ...check, ...run })),
      ],
      { requiredContexts: ["required"] },
    );
    expect(checks[1]?.category).toBe("superseded");
    expect(requeueChecksPassed(["required"], checks)).toBe(passed);
  },
);
