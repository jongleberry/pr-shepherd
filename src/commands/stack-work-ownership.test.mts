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
      'If you opened it, or the user asked you to shepherd it, run `pr-shepherd stack https://github.com/owner/repo/pull/1 https://github.com/owner/repo/pull/2 --until-terminal` instead (or `pr-shepherd stack "owner/repo#9" --until-terminal`; the stack number lists every layer)',
    );
    expect(steps[1]).toBe(
      "2. Start one concurrent one-PR session per command below; none for layers without one.",
    );
    expect(steps[2]).toContain("pull/2 --until-terminal");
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
