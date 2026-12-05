import { expect, it } from "vitest";
import { makeIterateResult } from "../../fixtures/cli-parser.iterate-fixtures.mts";
import type { IterateResult } from "../types.mts";
import { buildSimpleIterateInstructions } from "./iterate-instructions.mts";

it("gives READY one rerun time: the later of the countdown and the quota cadence", () => {
  const result = {
    ...makeIterateResult("ready"),
    remainingSeconds: 20,
    quotaWarning: {
      resource: "graphql",
      thresholdPercent: 30,
      remaining: 1400,
      limit: 5000,
      resetAt: 1_788_066_749,
      pollIntervalMinutes: 2,
      pollTimeoutMinutes: 4,
    },
  } as Exclude<IterateResult, { action: "triage" }>;

  const [step] = buildSimpleIterateInstructions(result);
  expect(step).toContain("Rerun this command in 120s");
  expect(step).not.toContain("when the timer elapses");
});
