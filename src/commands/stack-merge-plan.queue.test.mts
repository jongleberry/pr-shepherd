import { describe, expect, it } from "vitest";
import { row, stack } from "../../test-helpers/commands/poll-summary-stack.test-support.mts";
import { planStackMerge } from "./stack-merge-plan.mts";

const ready = { readyReceipt: true } as const;
const RERUN = "pr-shepherd stack https://github.com/acme/widgets/pull/2 --until-terminal --merge";

function mergeStep(requiresMergeQueue: boolean): string {
  const result = stack([row(1, 1, { ...ready, requiresMergeQueue }), row(2, 2, ready)]);
  return planStackMerge(result, { kind: "all" }, RERUN)!.instructions.at(-2)!;
}

describe("planStackMerge on a merge-queue trunk", () => {
  it("says the queue may land only the lower layers, and recovers with one merge", () => {
    const step = mergeStep(true);
    expect(step).toContain("--merge-action merge_queue");
    expect(step).toContain("One command queues every listed layer together.");
    expect(step).not.toContain("One command lands every listed layer");
    expect(step).toContain("`invalid_merge_commit` or `stack_out_of_order`");
    expect(step).toContain("Do not merge or queue the layers one at a time");
    expect(step).toContain("prints one merge for the layers still open");
  });

  it("keeps the one-command promise without a queue", () => {
    const step = mergeStep(false);
    expect(step).toContain("One command lands every listed layer.");
    expect(step).not.toContain("stack_out_of_order");
  });
});
