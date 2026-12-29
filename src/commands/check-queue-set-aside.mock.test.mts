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
