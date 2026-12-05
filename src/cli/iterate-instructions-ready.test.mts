import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeIterateResult } from "../../fixtures/cli-parser.iterate-fixtures.mts";
import { formatIterateResult } from "./iterate-formatter.mts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-05T22:48:00.400Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

it("tells a looping READY result the clock time to rerun at", () => {
  const result = makeIterateResult("ready");
  expect(result.action === "ready" && result.nextCheck).toBeFalsy();
  expect(formatIterateResult(result)).toContain(
    "Ready-delay has 127s left. Rerun this command at `2026-12-05T22:50:08Z`, when the timer elapses. Do not invent unrelated work.",
  );
});
