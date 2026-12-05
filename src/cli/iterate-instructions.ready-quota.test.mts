import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeIterateResult } from "../../fixtures/cli-parser.iterate-fixtures.mts";
import type { IterateResult } from "../types.mts";
import { buildSimpleIterateInstructions } from "./iterate-instructions.mts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-05T22:48:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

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
  expect(step).toContain("Rerun this command at `2026-12-05T22:50:00Z` (in 120s)");
  expect(step).not.toContain("when the timer elapses");
});
