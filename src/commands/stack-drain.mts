export { findHumanHandoffs, appendHumanHandoffInstructions } from "./stack-handoffs.mts";
import type { PollSummaryItem, PollSummaryResult, StackNextAction } from "../types.mts";
import type { ApproveCommands } from "./stack-merge-escalations.mts";
export { isStackLayerReady, stackPosition } from "./stack-merge-scope.mts";
import { stackLayerBlockReason } from "./stack-layer-readiness.mts";

/** The layer's only blocker is its missing one-PR READY receipt. */
const onlyLacksReceipt = (item: PollSummaryItem): boolean =>
  item.reasons.includes("ready-receipt-required") &&
  stackLayerBlockReason(item) === "no-ready-receipt";

export interface StackPlan {
  action: StackNextAction;
  stackMergeable: boolean;
  waiting?: boolean;
  /** Set only by {@link idleWaitPlan}: the layers whose one-PR probes could only report waiting. */
  idle?: PollSummaryItem[];
  /**
   * Set with {@link StackPlan.idle} when unlisted layers have work: their claim steps, which an
   * until-terminal poll never returns while it waits, so the stall escalation carries them.
   */
  claims?: string[];
  instructions: string[];
}

/**
 * A merge-requested, fully ready stack whose bottom open layer still targets
 * the merged layer below it until GitHub retargets it onto the stack base.
 */
export function retargetWaitPlan(first: PollSummaryItem): StackPlan {
  return {
    action: "wait",
    stackMergeable: true,
    waiting: true,
    instructions: [
      `1. PR #${first.pr} still targets \`${first.baseRefName}\` rather than \`${first.stack?.baseRefName}\`; wait for GitHub to retarget it before merging. Recheck at the configured polling cadence.`,
    ],
  };
}

/** Every remaining layer only waits on CI or merge state. */
export function idleWaitPlan(idle: PollSummaryItem[]): StackPlan {
  return {
    action: "wait",
    stackMergeable: false,
    waiting: true,
    idle,
    instructions: [
      `1. No one-PR session can advance the stack yet: ${describeIdleLayers(idle)}. Recheck at the configured polling cadence; Shepherd escalates \`stall-timeout\` if the stack does not change.`,
    ],
  };
}

function sessionInstruction(item: PollSummaryItem): string {
  const removal = item.queueRemoval
    ? ` PR #${item.pr} was removed from the merge queue (\`${item.queueRemoval.reason ?? "unknown reason"}\`${item.queueRemoval.actor ? ` by @${item.queueRemoval.actor}` : ""}).`
    : "";
  if (!item.pollCommand) {
    return ` PR #${item.pr} needs a one-PR Shepherd session, but no command was available.`;
  }
  const queueNote = item.queueRemoval
    ? " That session fixes failing queue CI, or investigates a removal with no failed check once, then escalates if it is unchanged."
    : "";
  const receiptNote = onlyLacksReceipt(item)
    ? " It looks ready, but only its own one-PR session records the READY receipt a stack merge needs."
    : "";
  return `${removal} Run \`${item.pollCommand}\`.${queueNote}${receiptNote}`;
}
export function describeIdleLayers(idle: PollSummaryItem[]): string {
  return idle.map((item) => `PR #${item.pr} (${item.reasons.join(", ")})`).join("; ");
}

/** True when the caller listed its own PRs, so rows carry `owned` and others are not theirs. */
export function hasListedOwnership(result: PollSummaryResult): boolean {
  return result.selection.kind === "stack" && result.selection.owned !== undefined;
}

/**
 * Layers with work that the caller did not list after `stack`. "Not listed" is about the command
 * line: the GitHub author cannot tell an agent from the person it pushes as, so the step prints
 * the command that lists it too and lets the caller decide whether it is its work. One step per
 * layer, so a caller that opened only some of them lists only those, and each command names PRs
 * explicitly (never the stack number, which would also pick up a layer added later). The printed
 * command never carries a merge flag: shepherding a layer is not approval to merge it, and under
 * a merge flag it runs only after this command's own merge steps, which still settle any request.
 */
function unlistedStep(
  item: PollSummaryItem,
  approve: ApproveCommands | undefined,
  merging: boolean,
): string {
  const command = approve?.([item.pr], true).listed;
  const rerun = command
    ? `\`${command}\``
    : `this \`stack\` command with #${item.pr} listed after \`stack\`${merging ? " and no merge flag" : ""}`;
  const claim = merging
    ? `first finish this command's steps (its merge request, resuming a pending request, and its rerun); then run ${rerun} to shepherd it. That command has no merge flag; list #${item.pr} in a merge command only if the user's merge request covers it.`
    : `run ${rerun} instead and follow that output rather than the steps below.`;
  return ` #${item.pr} has work but is not listed after \`stack\`, so this command starts no session for it. "Not listed" is about this command line, not authorship. If you opened #${item.pr}, or the user asked you to shepherd it, ${claim} Otherwise do not run a session for it.`;
}

export function appendAutonomousInstructions(
  instructions: string[],
  candidates: PollSummaryItem[],
  partial = false,
  approve?: ApproveCommands,
  merging = false,
): void {
  if (candidates.length === 0) return;
  const unlisted = partial ? candidates.filter((item) => !item.owned) : [];
  const listed = partial ? candidates.filter((item) => item.owned) : candidates;
  for (const item of unlisted) {
    instructions.push(`${instructions.length + 1}.${unlistedStep(item, approve, merging)}`);
  }
  if (listed.length === 0) return;
  const separate = listed.some(onlyLacksReceipt)
    ? " Run each command as its own session: one multi-PR `pr-shepherd <PR> <PR>` poll records no READY receipts."
    : "";
  instructions.push(
    `${instructions.length + 1}. Start one concurrent one-PR session per command below; none for layers without one.${separate}`,
  );
  for (const item of listed) {
    instructions.push(`${instructions.length + 1}.${sessionInstruction(item)}`);
  }
}
