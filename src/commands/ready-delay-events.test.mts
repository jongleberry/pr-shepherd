import { describe, expect, it } from "vitest";
import { computeKnownEventFloorUnix, computeLastEventAtUnix } from "./ready-delay-events.mts";
import type { CheckRun } from "../types.mts";

const check = (over: Partial<CheckRun>): CheckRun =>
  ({ name: "ci", status: "COMPLETED", conclusion: "SUCCESS", ...over }) as CheckRun;
const none = { passing: [], failing: [], skipped: [] };
const known = { lastPushAtUnix: 100, readyForReviewAtUnix: null as number | null | undefined };

describe("computeLastEventAtUnix", () => {
  it("is the newest of push, feedback, ready-for-review and check completion", () => {
    expect(computeLastEventAtUnix(known, none)).toBe(100);
    expect(computeLastEventAtUnix({ ...known, lastFeedbackAtUnix: 300 }, none)).toBe(300);
    expect(computeLastEventAtUnix({ ...known, readyForReviewAtUnix: 250 }, none)).toBe(250);
    // Skipped checks do not count toward readiness, so one finishing last moves nothing.
    const checks = {
      passing: [check({ completedAtUnix: 200 })],
      failing: [check({ completedAtUnix: 150, conclusion: "FAILURE" })],
      skipped: [check({ completedAtUnix: 900, conclusion: "SKIPPED" })],
    };
    expect(computeLastEventAtUnix(known, checks)).toBe(200);
  });

  it("counts every run of a check that ran for several events on the same commit", () => {
    // `push` and `pull_request` runs of one workflow share a name; the later completion wins
    // whichever order they arrive in.
    const push = check({ event: "push", completedAtUnix: 500 });
    const pull = check({ event: "pull_request", completedAtUnix: 200 });
    expect(computeLastEventAtUnix(known, { ...none, passing: [push, pull] })).toBe(500);
    expect(computeLastEventAtUnix(known, { ...none, passing: [pull, push] })).toBe(500);
    const failingPull = { ...pull, conclusion: "FAILURE", completedAtUnix: 700 } as CheckRun;
    expect(
      computeLastEventAtUnix(known, { ...none, passing: [push], failing: [failingPull] }),
    ).toBe(700);
  });

  it("uses a status context's creation time, but never a check run's suite creation", () => {
    const status = check({ source: "status_context", createdAtUnix: 400 });
    expect(computeLastEventAtUnix(known, { ...none, passing: [status] })).toBe(400);
    const run = check({ source: "check_run", createdAtUnix: 400 });
    expect(computeLastEventAtUnix(known, { ...none, passing: [run] })).toBeUndefined();
  });

  it("is unknown when any class is unknown", () => {
    expect(computeLastEventAtUnix({ readyForReviewAtUnix: null }, none)).toBeUndefined();
    expect(computeLastEventAtUnix({ lastPushAtUnix: 100 }, none)).toBeUndefined();
    expect(
      computeLastEventAtUnix({ ...known, unreadNodes: { feedback: true } }, none),
    ).toBeUndefined();
    expect(
      computeLastEventAtUnix({ ...known, unreadNodes: { checks: true } }, none),
    ).toBeUndefined();
    expect(computeLastEventAtUnix(known, { ...none, passing: [check({})] })).toBeUndefined();
  });
});

describe("computeKnownEventFloorUnix", () => {
  it("is the newest known time, skipping unknown classes and untimed check runs", () => {
    const checks = {
      passing: [check({ completedAtUnix: 700 }), check({ source: "check_run" })],
      failing: [],
    };
    expect(computeKnownEventFloorUnix({ lastFeedbackAtUnix: 300 }, checks)).toBe(700);
    expect(computeKnownEventFloorUnix({ readyForReviewAtUnix: null }, none)).toBeUndefined();
    expect(
      computeKnownEventFloorUnix({ lastPushAtUnix: 100, readyForReviewAtUnix: 900 }, none),
    ).toBe(900);
  });
});
