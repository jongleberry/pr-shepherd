import { describe, expect, it } from "vitest";
import { makeIterateResult } from "../../../fixtures/cli-parser.iterate-fixtures.mts";
import { formatIterateResult } from "../../cli/iterate-formatter.mts";
import { projectIterateLean, projectIterateVerbose } from "../../cli/iterate-lean.mts";
import type { EditedComment, IterateResult, Review } from "../../types.mts";
import { attachShowStep } from "./show-step.mts";

const review = (id: string, extra: Partial<Review> = {}): Review => ({
  id,
  author: "alice",
  authorType: "User",
  body: `body ${id}`,
  ...extra,
});

function triage(fields: Record<string, unknown>): IterateResult {
  const result = makeIterateResult("triage");
  if (result.action !== "triage") throw new Error("expected triage fixture");
  const empty = {
    threads: [],
    resolutionOnlyThreads: [],
    actionableComments: [],
    changesRequestedReviews: [],
    firstLookSummaries: [],
    editedSummaries: [],
    surfacedApprovals: [],
    firstLookThreads: [],
    firstLookComments: [],
  };
  return { ...result, triage: { ...result.triage, ...empty, ...fields } };
}

/** The triage steps after attaching, for a tick whose own steps are `steps`. */
function withShowStep(result: IterateResult, steps: string[]): string[] {
  if (result.action !== "triage") throw new Error("expected triage");
  const attached = attachShowStep({
    ...result,
    triage: { ...result.triage, instructions: steps },
  });
  return attached.action === "triage" ? attached.triage.instructions : [];
}

const shownIds = (steps: string[]) =>
  [...steps[0]!.matchAll(/ show \S+ --ids ([^\s`]+)/g)].map((match) => match[1]!.split(","));

describe("attachShowStep", () => {
  it("names every printed body that no step lists, once, before the other steps", () => {
    const steps = withShowStep(
      triage({
        firstLookThreads: [{ id: "PRRT_resolved" }],
        firstLookSummaries: [review("PRR_first")],
        editedSummaries: [review("PRR_edited")],
        surfacedApprovals: [review("PRR_approved"), review("PRR_first")],
        changesRequestedReviews: [review("PRR_changes")],
        firstLookComments: [{ id: "IC_minimized", body: "text" }],
      }),
      ["Run: `pr-shepherd apply review 42 --minimize-comment-ids PRR_first`", "Rerun."],
    );

    expect(shownIds(steps)).toEqual([
      ["PRRT_resolved", "PRR_changes", "PRR_edited", "PRR_approved", "IC_minimized"],
    ]);
    expect(steps.slice(1)).toEqual([
      "Run: `pr-shepherd apply review 42 --minimize-comment-ids PRR_first`",
      "Rerun.",
    ]);
  });

  it("does not take an ID as listed because a longer one is", () => {
    const threads = [{ id: "rest-thread-1" }, { id: "rest-thread-12" }];
    const steps = withShowStep(triage({ threads }), ["Run: `x --reply-thread-ids rest-thread-12`"]);
    expect(shownIds(steps)).toEqual([["rest-thread-1"]]);
  });

  it("adds nothing when no body is missing: none printed, or all listed", () => {
    const reminders = triage({
      surfacedApprovals: [review("PRR_empty", { body: " " })],
      changesRequestedReviews: [review("PRR_seen", { staleBotCr: true })],
    });
    expect(withShowStep(reminders, ["Rerun."])).toEqual(["Rerun."]);
    const listed = triage({ threads: [{ id: "PRRT_1" }] });
    expect(withShowStep(listed, ["`--reply-thread-ids PRRT_1`"])).toHaveLength(1);
  });

  it("splits the IDs into commands `show` accepts", () => {
    const threads = Array.from({ length: 101 }, (_, i) => ({ id: `PRRT_${i}` }));
    const groups = shownIds(withShowStep(triage({ threads }), []));
    expect(groups.map((ids) => ids.length)).toEqual([100, 1]);
  });

  it("covers escalations and edited comments in text and JSON alike", () => {
    const edited = { ...review("IC_edited"), url: "", isMinimized: false } as EditedComment;
    const escalate = makeIterateResult("escalate");
    if (escalate.action !== "escalate") throw new Error("expected escalate fixture");
    escalate.escalate.firstLookSummaries = [review("PRR_escalated")];
    escalate.escalate.editedSummaries = [review("PRR_escalated_edit")];
    escalate.escalate.changesRequestedReviews = [
      review("PRR_changes"),
      review("PRR_seen", { staleBotCr: true }),
    ];
    const merge = { ...makeIterateResult("merge"), editedComments: [edited] } as IterateResult;

    for (const [input, ids] of [
      [escalate, ["PRR_changes", "PRR_escalated", "PRR_escalated_edit"]],
      [merge, ["IC_edited"]],
    ] as const) {
      const result = attachShowStep(input);
      const { instructions } = projectIterateLean(result) as { instructions: string[] };
      const verbose = projectIterateVerbose(result);
      expect(verbose).toMatchObject({ instructions });
      expect(verbose).not.toHaveProperty("showStep");
      expect(shownIds(instructions)[0]).toEqual(expect.arrayContaining([...ids]));
      expect(shownIds(instructions)[0]).not.toContain("PRR_seen");
      expect(formatIterateResult(result)).toContain(`1. ${instructions[0]}`);
    }
  });

  it("adds nothing to cancel, which prints no instructions", () => {
    const edited = { ...review("IC_edited"), url: "", isMinimized: false } as EditedComment;
    const cancel = { ...makeIterateResult("cancel"), editedComments: [edited] } as IterateResult;
    expect(attachShowStep(cancel)).toBe(cancel);
  });
});
