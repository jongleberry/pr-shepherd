import { describe, expect, it } from "vitest";
import { row, stack } from "../../test-helpers/commands/poll-summary-stack.test-support.mts";
import { freshLoadConfig, writeRc } from "../../test-helpers/config/load-test-support.mts";
import { withPollSummaryInstructions } from "./poll-summary-instructions.mts";

const ready = { readyReceipt: true } as const;

describe("stack merge method", () => {
  it("uses merge commits when squash is disabled", () => {
    const result = withPollSummaryInstructions(
      {
        ...stack([row(1, 1, ready)]),
        allowedMergeMethods: ["merge"],
      },
      true,
    );
    expect(result.nextAction).toBe("merge");
    expect(result.instructions?.[0]).toContain("--merge-action direct_merge --method merge");
    expect(result.instructions?.[0]).not.toContain("--method squash");
  });

  it("picks rebase over merge when the trunk requires linear history and squash is disabled", () => {
    const result = withPollSummaryInstructions(
      {
        ...stack([row(1, 1, { ...ready, requiresLinearHistory: true })]),
        allowedMergeMethods: ["merge", "rebase"],
      },
      true,
    );
    expect(result.nextAction).toBe("merge");
    expect(result.instructions?.[0]).toContain("--method rebase");
    expect(result.instructions?.[0]).not.toContain("--method merge");
  });

  it("escalates when linear history is required and only merge commits are allowed", () => {
    const result = withPollSummaryInstructions(
      {
        ...stack([row(1, 1, { ...ready, requiresLinearHistory: true })]),
        allowedMergeMethods: ["merge"],
      },
      true,
    );
    expect(result.nextAction).toBe("escalate");
  });

  it("escalates when the repository allows no merge method", () => {
    const result = withPollSummaryInstructions(
      {
        ...stack([row(1, 1, ready)]),
        allowedMergeMethods: [],
      },
      true,
    );
    expect(result.nextAction).toBe("escalate");
    expect(result.instructions?.join("\n")).toContain("allows no merge method");
    expect(result.instructions?.join("\n")).not.toContain("gh stack merge");
  });

  it("pins the merge to the approved heads and runs over REST from a GraphQL session", () => {
    const result = withPollSummaryInstructions(stack([row(1, 1, ready), row(2, 2, ready)]), true);
    const step = result.instructions![0]!;
    expect(result.nextAction).toBe("merge");
    expect(step).toContain("pr-shepherd apply merge https://github.com/acme/widgets/pull/2");
    expect(step).toContain(`--require-sha ${"2".padStart(40, "0")}`);
    expect(step).toContain("--merge-action direct_merge --method squash");
    expect(step).toContain("--expected-stack");
    expect(step).toContain(`"headRefOid":"${"1".padStart(40, "0")}"`);
    expect(step).toContain("--transport rest");
    expect(step).not.toContain("gh stack");
    expect(step).not.toContain("gh extension");
  });

  it("queues the prefix without a direct method when the trunk requires a merge queue", () => {
    const result = withPollSummaryInstructions(
      stack([row(1, 1, { ...ready, requiresMergeQueue: true })]),
      true,
    );
    expect(result.instructions![0]).toContain("--merge-action merge_queue");
    expect(result.instructions![0]).not.toContain("--method");
  });

  it("uses the configured direct method", async () => {
    writeRc("merge:\n  method: squash\n");
    await freshLoadConfig();
    const { withPollSummaryInstructions: fresh } = await import("./poll-summary-instructions.mts");
    const result = fresh(stack([row(1, 1, ready)]), true);
    expect(result.instructions![0]).toContain("--method squash");
  });
});
