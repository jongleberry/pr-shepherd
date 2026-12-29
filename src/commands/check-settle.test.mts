import { describe, expect, it } from "vitest";
import type { ClassifiedCheck } from "../types.mts";
import { headStillSettling } from "./check-settle.mts";

const NOW = 1_000;
const settling = (
  age: number | undefined,
  checks: ClassifiedCheck[] = [],
  actionsWorkflowInProgress = false,
) =>
  headStillSettling({
    checks,
    actionsWorkflowInProgress,
    nowUnix: NOW,
    ...(age !== undefined && { headFreshAtUnix: NOW - age }),
  });
const check = (
  category: ClassifiedCheck["category"],
  event: string | null = "pull_request",
): ClassifiedCheck => ({
  name: "check",
  status: "COMPLETED",
  conclusion: category === "skipped" ? "SKIPPED" : "SUCCESS",
  detailsUrl: "",
  event,
  runId: event === null ? null : "1",
  category,
});
const thirdParty = check("passed", null);

describe("headStillSettling", () => {
  it.each([
    ["no check", [], 60],
    ["only third-party checks", [thirdParty], 60],
    ["only skipped third-party checks", [check("skipped", null)], 60],
    ["only skipped Actions checks", [check("skipped")], 180],
    ["skipped Actions checks and passing third-party checks", [thirdParty, check("skipped")], 180],
  ])("holds a head with %s until its window ends", (_name, checks, window) => {
    expect(settling(window - 1, checks)).toBe(true);
    expect(settling(window, checks)).toBe(false);
  });

  it.each(["passed", "failing", "in_progress"] as const)(
    "does not hold a head with an Actions check that is %s",
    (category) => {
      expect(settling(1, [check("skipped"), check(category)])).toBe(false);
    },
  );

  it("does not hold when the age is unknown", () => {
    expect(settling(undefined, [check("skipped")])).toBe(false);
  });

  it("leaves a running Actions suite to its own guard only when nothing has reported", () => {
    expect(settling(1, [], true)).toBe(false);
    expect(settling(1, [thirdParty], true)).toBe(true);
  });
});
