import { describe, expect, it, vi } from "vitest";

const { mockFindStale } = vi.hoisted(() => ({
  mockFindStale: vi.fn(async (): Promise<{ instructions: string[] } | null> => null),
}));
vi.mock("./iterate/stale-ancestry.mts", () => ({ findStaleNativeStackAncestry: mockFindStale }));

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

  it("keeps the stale-ancestry steps on the same tick", async () => {
    mockFindStale.mockResolvedValueOnce({ instructions: ["Restack this layer."] });
    mockRunCheck.mockResolvedValue(makeReport({ status: "READY", descriptionGhHint: true }));

    const result = await runIterate(makeOpts());

    if (result.action !== "triage") throw new Error(`expected triage, got ${result.action}`);
    expect(result.triage.instructions[0]).toContain(STEP);
    expect(result.triage.instructions).toContain("Restack this layer.");
  });

  it("keeps the queue-removal steps on the same tick", async () => {
    mockRunCheck.mockResolvedValue(
      makeReport({
        descriptionGhHint: true,
        mergeQueue: {
          enabled: true,
          inQueue: false,
          latestRemoval: { reason: "MANUAL", actor: "maintainer", createdAtUnix: 1_700_000_000 },
        },
      }),
    );

    const result = await runIterate(makeOpts({ merge: true }));

    if (result.action !== "triage") throw new Error(`expected triage, got ${result.action}`);
    expect(result.triage.instructions[0]).toContain(STEP);
    expect(result.triage.instructions.join("\n")).toContain('Playbook: "Merge queue ejection"');
  });

  it("asks for the fix instead of waiting for an active auto-merge", async () => {
    mockRunCheck.mockResolvedValue(
      makeReport({
        descriptionGhHint: true,
        mergeQueue: {
          enabled: false,
          inQueue: false,
          autoMergeRequest: { mergeMethod: "SQUASH", enabledBy: "author" },
        },
      }),
    );

    const result = await runIterate(makeOpts({ merge: true }));

    if (result.action !== "triage") throw new Error(`expected triage, got ${result.action}`);
    expect(result.triage.instructions[0]).toContain(STEP);
  });
});
