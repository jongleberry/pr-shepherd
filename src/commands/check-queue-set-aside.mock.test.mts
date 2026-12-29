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
