import { describe, expect, it } from "vitest";
import { row, stack } from "../../test-helpers/commands/poll-summary-stack.test-support.mts";
import type { PollSummaryResult } from "../types.mts";
import { withPollSummaryInstructions } from "./poll-summary-instructions.mts";

const text = (result: PollSummaryResult) => result.instructions?.join("\n") ?? "";

describe("stack session ownership wording", () => {
  const list = (prs: number[], flag = "") =>
    `pr-shepherd stack ${prs.map((pr) => `https://github.com/owner/repo/pull/${pr}`).join(" ")} --until-terminal${flag}`;

  it("does not emit a session command for a layer the viewer does not own", () => {
    const unowned = row(1, 1, { action: "triage", reasons: ["failing-checks"] });
    delete unowned.owned;
    const base = stack([unowned]);
    const result = withPollSummaryInstructions(
      { ...base, selection: { ...base.selection, owned: [2] } } as typeof base,
      false,
    );
    expect(text(result)).toContain(
      '1. #1 has work but is not listed after `stack`, so this command starts no session for it. "Not listed" is about this command line, not authorship.',
    );
    expect(text(result)).toContain(
      "run this `stack` command with #1 listed after `stack` instead and follow that output rather than the steps below. Otherwise do not run a session for it.",
    );
    expect(text(result)).not.toContain("pull/1 --until-terminal");
    expect(text(result)).not.toContain("is not owned");
  });

  it("prints the command that lists an unlisted layer with work, before the listed sessions", () => {
    const unowned = row(1, 1, { action: "triage", reasons: ["failing-checks"] });
    delete unowned.owned;
    const mine = row(2, 2, { action: "triage", reasons: ["failing-checks"] });
    const base = stack([unowned, mine]);
    const result = withPollSummaryInstructions(
      { ...base, selection: { ...base.selection, owned: [2] } } as typeof base,
      false,
      list([2]),
      undefined,
      (extra) => ({
        listed: list([...extra, 2].sort()),
        whole: 'pr-shepherd stack "owner/repo#9"',
      }),
    );
    const steps = result.instructions ?? [];
    expect(steps[0]).toContain(
      `If you opened #1, or the user asked you to shepherd it, run \`${list([1, 2])}\` instead and follow that output rather than the steps below.`,
    );
    expect(steps[0]).not.toContain("owner/repo#9");
    expect(steps[1]).toBe(
      "2. Start one concurrent one-PR session per command below; none for layers without one.",
    );
    expect(steps[2]).toContain("pull/2 --until-terminal");
  });

  it("gives each unlisted layer its own command, so a caller can list only the ones it opened", () => {
    const lower = row(1, 1, { action: "triage", reasons: ["failing-checks"] });
    const upper = row(3, 3, { action: "triage", reasons: ["failing-checks"] });
    delete lower.owned;
    delete upper.owned;
    const base = stack([
      lower,
      row(2, 2, { action: "triage", reasons: ["failing-checks"] }),
      upper,
    ]);
    const result = withPollSummaryInstructions(
      { ...base, selection: { ...base.selection, owned: [2] } } as typeof base,
      false,
      list([2]),
      undefined,
      (extra) => ({ listed: list([...extra, 2].sort()), whole: "" }),
    );
    const steps = result.instructions ?? [];
    expect(steps[0]).toMatch(/^1\. #1 has work/);
    expect(steps[0]).toContain(`\`${list([1, 2])}\``);
    expect(steps[1]).toMatch(/^2\. #3 has work/);
    expect(steps[1]).toContain(`\`${list([2, 3])}\``);
  });

  it("keeps the merge steps first and never prints a merge flag in the listing command", () => {
    const mine = row(1, 1, { action: "triage", reasons: ["failing-checks"] });
    const unowned = row(2, 2, { action: "triage", reasons: ["failing-checks"] });
    delete unowned.owned;
    const base = stack([mine, unowned]);
    const calls: Array<boolean | undefined> = [];
    const result = withPollSummaryInstructions(
      { ...base, selection: { ...base.selection, owned: [1] } } as typeof base,
      true,
      list([1], " --merge"),
      { kind: "all" },
      (extra, shepherdOnly) => {
        calls.push(shepherdOnly);
        return { listed: list([1, ...extra], shepherdOnly ? "" : " --merge"), whole: "" };
      },
    );
    const step = (result.instructions ?? []).find((line) => line.includes("#2 has work"));
    expect(calls).toEqual([true]);
    expect(step).toContain(
      `first finish this command's steps (its merge request, resuming a pending request, and its rerun); then run \`${list([1, 2])}\` to shepherd it. That command has no merge flag; list #2 in a merge command only if the user's merge request covers it.`,
    );
    expect(step).not.toContain("rather than the steps below");
    expect(step).not.toContain("--merge`");
  });

  it("says every layer is the caller's when the whole stack is owned", () => {
    const result = withPollSummaryInstructions(
      stack([row(1, 1, { action: "triage", reasons: ["failing-checks"] })]),
      false,
    );
    expect(text(result)).toContain("none for layers without one");
    expect(text(result)).not.toContain("not listed after `stack`");
  });

  it("bounds branch updates in a merge plan that also delegates a session", () => {
    const base = stack([
      row(1, 1, { readyReceipt: true }),
      row(2, 2, { action: "triage", reasons: ["conflicts"], mergeable: "CONFLICTING" }),
      row(3, 3, { owned: false } as never),
    ]);
    const unowned = base.prs.map(({ owned, ...item }) =>
      item.pr === 3 ? item : { ...item, owned },
    );
    const listed = { ...base, prs: unowned, selection: { ...base.selection, owned: [1, 2] } };
    const result = withPollSummaryInstructions(listed as typeof base, true, undefined, {
      kind: "ready",
    });
    expect(result.nextAction).toBe("merge");
    expect(text(result)).toContain("Branch updates: #3 is not listed after `stack`");
  });
});
