import type { IterateResult, IterateResultBase, ShepherdReport } from "../../types.mts";
import { renderShellCommand } from "../../cli/runner.mts";
import { formatPrUrl } from "../../pr-reference.mts";
import {
  headChangeSignature,
  readHeadChangeSeen,
  writeHeadChangeSeen,
} from "../../state/head-change-seen.mts";
import type { StateKey } from "../../state/signature-marker.mts";
import { inlineCode } from "../../util/markdown.mts";
import { buildDequeueCommand } from "./merge-plan.mts";
import { stateUnavailableResult } from "./state-unavailable.mts";
import { buildUnreportedFixResult } from "./unreported-required.mts";

function undoCommands(report: ShepherdReport): string {
  const disableAuto = ["gh", "pr", "merge", String(report.pr), "--repo", report.repo];
  const commands = [
    ...(report.mergeQueue?.autoMergeRequest ? [[...disableAuto, "--disable-auto"]] : []),
    ...(report.mergeQueue?.inQueue ? [buildDequeueCommand(report.nodeId)] : []),
  ];
  return commands.map((argv) => inlineCode(renderShellCommand(argv))).join(", then ");
}

function buildInstructions(report: ShepherdReport): string[] {
  const { headAtRequest } = report.mergeQueue!.headChangedSinceRequest!;
  const from = headAtRequest ? `from ${inlineCode(headAtRequest)} ` : "";
  const stackNote =
    report.mergeQueue?.inQueue && report.mergeStatus.mergeRequirements?.stack
      ? " Queued stack layers above this one may leave the queue too."
      : "";
  return [
    `The head of PR #${report.pr} moved ${from}to ${inlineCode(report.headSha ?? "unknown")} after its merge was requested. GitHub merges the current head: \`--match-head-commit\` is checked only when the merge command runs. Check whether the current head has the review this repository needs.`,
    `If it does, or the push only updated the branch from its base and this repository keeps approvals across that, leave the request in place. Otherwise undo it: run ${undoCommands(report)}.${stackNote} Get the current head reviewed before requesting the merge again.`,
  ];
}

/**
 * The first presented tick for a head that moved after its merge was requested is one `triage`;
 * the same head and request then follow the normal route, with the change still in the header.
 */
export async function planHeadChange(input: {
  base: IterateResultBase;
  report: ShepherdReport;
  stateKey: StateKey;
  /** Internal preview ticks must not consume the one triage tick. */
  persistState: boolean;
}): Promise<IterateResult | null> {
  const { base, report, stateKey, persistState } = input;
  const change = report.mergeQueue?.headChangedSinceRequest;
  if (!change) return null;
  const signature = headChangeSignature(report.headSha ?? "unknown", change.requestedAtUnix);
  if (await readHeadChangeSeen(stateKey, signature)) return null;
  // A reused cached report is re-run by the poll before it is shown.
  if (persistState && report.fingerprintReused !== true) {
    const saveError = await writeHeadChangeSeen(stateKey, signature);
    if (saveError) {
      return stateUnavailableResult(base, formatPrUrl(report.repo, report.pr), saveError);
    }
  }
  return buildUnreportedFixResult(base, report, buildInstructions(report));
}
