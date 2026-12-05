import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BranchUpdateMethod } from "./branch-update.mts";
import { withStackBoundary } from "./stack-boundary.mts";
import { runWithGithubTransport } from "../../github/transport.mts";

const mockLoadConfig = vi.hoisted(() => vi.fn());
vi.mock("../../config/load.mts", () => ({ loadConfig: mockLoadConfig }));

const { buildBranchPushInstruction, buildConflictInstruction } =
  await import("./native-stack-rebase.mts");
const { queueEjectionSteps } = await import("./queue-recovery-instructions.mts");
const { buildReleasedBlockerInstruction, buildRepeatedWorkflowBranchRecoveryInstructions } =
  await import("./check-instructions.mts");

const use = (method: BranchUpdateMethod) =>
  mockLoadConfig.mockReturnValue({ iterate: { "branch-update": method } });

const NEVER = "Never merge any other branch into the PR.";

describe("configured branch update", () => {
  beforeEach(() => mockLoadConfig.mockReset());

  it("rebases and force-pushes with lease under rebase", () => {
    use("rebase");
    expect(buildConflictInstruction(undefined)).toBe(
      `The branch has merge conflicts (see \`**branch**\` above). Rebase the branch onto the base branch and resolve each conflict keeping both sides' changes unless they contradict. ${NEVER}`,
    );
    expect(buildBranchPushInstruction(undefined, true, "")).toBe(
      "Commit any remaining conflict-resolution changes and push to the PR head branch with `--force-with-lease`.",
    );
    expect(buildBranchPushInstruction(undefined, false, "")).toBe(
      "Push the updated PR head branch with `--force-with-lease` before iterating immediately.",
    );
    expect(buildBranchPushInstruction(undefined, false, "", true)).toContain(
      "(`--force-with-lease` if you rebased it, a normal push if only a fix changed it)",
    );
  });

  it("merges the base and pushes normally under merge", () => {
    use("merge");
    expect(buildConflictInstruction(undefined)).toBe(
      `The branch has merge conflicts (see \`**branch**\` above). Merge the base branch into the branch and resolve each conflict keeping both sides' changes unless they contradict. ${NEVER}`,
    );
    expect(buildBranchPushInstruction(undefined, true, "")).toBe(
      "Commit any remaining conflict-resolution changes and push to the PR head branch with a normal push.",
    );
    expect(buildBranchPushInstruction(undefined, false, "")).toBe(
      "Push the updated PR head branch with a normal push before iterating immediately.",
    );
    expect(buildBranchPushInstruction(undefined, false, "", true)).not.toContain("--force");
  });

  it("names the method in the merge-queue ejection update", () => {
    use("rebase");
    expect(queueEjectionSteps("requeue", undefined, false)[0]).toContain(
      `Rebase the PR head onto the latest base first. ${NEVER}`,
    );
    use("merge");
    expect(queueEjectionSteps("requeue", undefined, false)[0]).toContain(
      `Merge the latest base into the PR head first. ${NEVER}`,
    );
  });

  it("keeps the native-stack route whatever the setting says", () => {
    use("merge");
    expect(buildConflictInstruction("run `gh stack rebase`.")).toContain("run `gh stack rebase`.");
    expect(queueEjectionSteps("requeue", "run `gh stack rebase`.", false)[0]).toContain(
      "Update the stack from the latest base first: run `gh stack rebase`.",
    );
    expect(buildBranchPushInstruction("run `gh stack rebase`.", true, "")).toContain(
      "gh stack push",
    );
  });

  it("names the method in the released-blocker and repeated-workflow updates", () => {
    use("rebase");
    expect(buildReleasedBlockerInstruction(42)).toContain(
      "Rebase this PR branch onto the base branch with `gh pr update-branch 42 --rebase`.",
    );
    expect(
      buildRepeatedWorkflowBranchRecoveryInstructions("main", true, {
        isBehind: true,
        hasConflicts: false,
      })[1],
    ).toBe(`Rebase the PR branch onto \`main\`. ${NEVER}`);
    use("merge");
    expect(buildReleasedBlockerInstruction(42)).toContain(
      "Merge the base branch into this PR branch with `gh pr update-branch 42`.",
    );
    expect(buildReleasedBlockerInstruction(42)).not.toContain("--rebase");
    expect(
      buildRepeatedWorkflowBranchRecoveryInstructions("main", true, {
        isBehind: false,
        hasConflicts: true,
      })[1],
    ).toBe(
      `Merge \`main\` into the PR branch, resolving conflicts as part of that update. ${NEVER}`,
    );
  });

  it("pushes after the REST released-blocker update", async () => {
    use("rebase");
    expect(
      await runWithGithubTransport("rest", async () => buildReleasedBlockerInstruction(42)),
    ).toContain(
      "Rebase this PR branch onto the base branch and push to the PR head branch with `--force-with-lease`. " +
        NEVER,
    );
    use("merge");
    expect(
      await runWithGithubTransport("rest", async () => buildReleasedBlockerInstruction(42)),
    ).toContain(
      "Merge the base branch into this PR branch and push to the PR head branch with a normal push. " +
        NEVER,
    );
  });

  it("uses the stack route for a released blocker on a native-stack layer whatever the setting says", () => {
    use("merge");
    expect(buildReleasedBlockerInstruction(42, "Run `gh stack rebase`.")).toBe(
      `Run \`gh stack rebase\`. Then push the rewritten stack with \`gh stack push\`. ${NEVER} Do not rerun the job; a rerun retests the old merge ref.`,
    );
  });

  it("keeps the ownership boundary in the released-blocker push on a native-stack layer", async () => {
    use("merge");
    const owned = (pr: number, position: number) => ({
      pr,
      position,
      owned: true,
      branch: `b${pr}`,
    });
    const unowned = (pr: number, position: number) => ({
      pr,
      position,
      owned: false,
      branch: `b${pr}`,
    });
    const route = "Run `gh stack rebase --downstack`.";
    const text = (layers: ReturnType<typeof owned>[]) =>
      withStackBoundary(1, layers, async () => buildReleasedBlockerInstruction(1, route));

    const above = await text([owned(1, 1), unowned(2, 2)]);
    expect(above).toContain("Then push only the listed branches (`b1`)");
    expect(above).toContain("do not run `gh stack push`");
    expect(above).not.toContain("Then push the rewritten stack");

    const below = await text([unowned(0, 0), owned(1, 1)]);
    expect(below).toContain("Then do not push the stack");
    expect(below).not.toContain("push only the listed branches");

    expect(await text([owned(1, 1), owned(2, 2)])).toContain(
      "Then push the rewritten stack with `gh stack push`.",
    );
  });
});
