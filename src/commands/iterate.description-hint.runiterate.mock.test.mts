import { describe, expect, it } from "vitest";
import {
  makeOpts,
  makeReport,
  mockRunCheck,
  mockUpdateReadyDelay,
  registerIterateHooks,
} from "../../test-helpers/commands/iterate-test-support.mts";
import { runIterate } from "./iterate/index.mts";

registerIterateHooks();

const STEP = "Remove the `gh event listen` hint from the PR description";
const elapsed = { isReady: true, shouldCancel: true, remainingSeconds: 0 };

describe("runIterate: gh hint in the PR description", () => {
  it.each([
    ["ready", {}],
    ["merge requested", { merge: true }],
  ])("asks for the fix instead of finishing a ready PR (%s)", async (_name, opts) => {
    mockUpdateReadyDelay.mockResolvedValue(elapsed);
    mockRunCheck.mockResolvedValue(makeReport({ status: "READY", descriptionGhHint: true }));

    const result = await runIterate(makeOpts(opts));

    if (result.action !== "triage") throw new Error(`expected triage, got ${result.action}`);
    expect(result.triage.instructions[0]).toContain(STEP);
    expect(result.triage.instructions).toHaveLength(2);
    // The ready delay does not count down while the hint is there.
    expect(mockUpdateReadyDelay.mock.calls[0]![1]).toBe(false);
  });

  it("finishes the same PR once the hint is gone", async () => {
    mockUpdateReadyDelay.mockResolvedValue(elapsed);
    mockRunCheck.mockResolvedValue(makeReport({ status: "READY" }));

    expect((await runIterate(makeOpts())).action).toBe("cancel");
  });

  it("leads the steps for other work", async () => {
    const report = makeReport({ status: "FAILING", descriptionGhHint: true });
    report.mergeStatus = { ...report.mergeStatus, status: "CONFLICTS" };
    mockRunCheck.mockResolvedValue(report);

    const result = await runIterate(makeOpts());

    if (result.action !== "triage") throw new Error(`expected triage, got ${result.action}`);
    expect(result.triage.instructions[0]).toContain(STEP);
    expect(result.triage.instructions.join("\n")).toContain("merge conflicts");
    expect(result.triage.instructions.filter((step) => step.includes(STEP))).toHaveLength(1);
  });
});
