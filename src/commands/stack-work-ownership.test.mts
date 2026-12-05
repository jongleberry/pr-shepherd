import { describe, expect, it } from "vitest";
import { row, stack } from "../../test-helpers/commands/poll-summary-stack.test-support.mts";
import type { PollSummaryResult } from "../types.mts";
import { withPollSummaryInstructions } from "./poll-summary-instructions.mts";

const text = (result: PollSummaryResult) => result.instructions?.join("\n") ?? "";

describe("stack session ownership wording", () => {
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
      "rerun this `stack` command with it listed after `stack` instead and follow that output rather than the steps below. Otherwise do not run a session for it.",
    );
    expect(text(result)).not.toContain("pull/1 --until-terminal");
    expect(text(result)).not.toContain("is not owned");
  });

  it("prints the commands that list an unlisted layer with work, before the listed sessions", () => {
    const unowned = row(1, 1, { action: "triage", reasons: ["failing-checks"] });
    delete unowned.owned;
    const mine = row(2, 2, { action: "triage", reasons: ["failing-checks"] });
    const base = stack([unowned, mine]);
    const result = withPollSummaryInstructions(
      { ...base, selection: { ...base.selection, owned: [2] } } as typeof base,
      false,
      "pr-shepherd stack https://github.com/owner/repo/pull/2 --until-terminal",
      undefined,
      (extra) => ({
        listed: `pr-shepherd stack ${[...extra, 2].map((pr) => `https://github.com/owner/repo/pull/${pr}`).join(" ")} --until-terminal`,
        whole: 'pr-shepherd stack "owner/repo#9" --until-terminal',
      }),
    );
    const steps = result.instructions ?? [];
    expect(steps[0]).toContain(
      'If you opened it, or the user asked you to shepherd it, run `pr-shepherd stack https://github.com/owner/repo/pull/1 https://github.com/owner/repo/pull/2 --until-terminal` instead (or, only if every layer of this stack is yours, `pr-shepherd stack "owner/repo#9" --until-terminal`)',
    );
    expect(steps[1]).toBe(
      "2. Start one concurrent one-PR session per command below; none for layers without one.",
    );
    expect(steps[2]).toContain("pull/2 --until-terminal");
  });

  it("never prints a merge flag in the command that lists an unlisted layer", () => {
    const mine = row(1, 1, { action: "triage", reasons: ["failing-checks"] });
    const unowned = row(2, 2, { action: "triage", reasons: ["failing-checks"] });
    delete unowned.owned;
    const base = stack([mine, unowned]);
    const calls: Array<boolean | undefined> = [];
    const result = withPollSummaryInstructions(
      { ...base, selection: { ...base.selection, owned: [1] } } as typeof base,
      true,
      "pr-shepherd stack https://github.com/owner/repo/pull/1 --until-terminal --merge",
      { kind: "all" },
      (extra, shepherdOnly) => {
        calls.push(shepherdOnly);
        const flag = shepherdOnly ? "" : " --merge";
        return {
          listed: `pr-shepherd stack ${[1, ...extra].map((pr) => `https://github.com/owner/repo/pull/${pr}`).join(" ")} --until-terminal${flag}`,
          whole: `pr-shepherd stack "owner/repo#9" --until-terminal${flag}`,
        };
      },
    );
    const step = (result.instructions ?? []).find((line) => line.includes("#2 has work"));
    expect(calls).toContain(true);
    expect(step).toContain(
      'run `pr-shepherd stack https://github.com/owner/repo/pull/1 https://github.com/owner/repo/pull/2 --until-terminal` instead (or, only if every layer of this stack is yours, `pr-shepherd stack "owner/repo#9" --until-terminal`)',
    );
    expect(step).toContain(
      "That command has no merge flag, so it shepherds it without merging; list it in a merge command only if the user's merge request covers it.",
    );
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
