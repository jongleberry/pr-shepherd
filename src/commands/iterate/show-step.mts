import { buildPrShepherdCommand } from "../../cli/runner.mts";
import { formatPrUrl } from "../../pr-reference.mts";
import type { IterateResult } from "../../types.mts";
import { SHOW_MAX_IDS } from "../show.mts";

interface Item {
  id: string;
  body?: string;
}

/** IDs of the review items whose text this result prints: threads first, then other bodies. */
function printedBodyIds(result: IterateResult): string[] {
  const threads: Item[] = [];
  const bodies: Item[] = [];
  if (result.action === "triage") {
    const { triage } = result;
    threads.push(...triage.threads, ...triage.resolutionOnlyThreads, ...triage.firstLookThreads);
    bodies.push(
      ...triage.actionableComments,
      // A re-surfaced bot review prints a one-line reminder, not its body.
      ...triage.changesRequestedReviews.filter((review) => !review.staleBotCr),
      ...triage.firstLookSummaries,
      ...triage.editedSummaries,
      ...triage.surfacedApprovals,
      ...triage.firstLookComments,
    );
  } else if (result.action === "escalate") {
    const { escalate } = result;
    threads.push(...escalate.unresolvedThreads);
    bodies.push(
      ...escalate.changesRequestedReviews.filter((review) => !review.staleBotCr),
      ...(escalate.firstLookSummaries ?? []),
      ...(escalate.editedSummaries ?? []),
      ...escalate.ambiguousComments,
    );
  }
  bodies.push(...(result.editedComments ?? []));
  const printed = [...threads, ...bodies.filter((item) => item.body?.trim())];
  return [...new Set(printed.map((item) => item.id))];
}

/**
 * Adds the leading step that names every printed body whose ID no other step carries. A tool display
 * that cuts the output keeps `## Instructions`, so this is the only place those IDs survive.
 *
 * Call it inside the request's transport and working-directory scopes, which choose the command's
 * launcher and `--transport`. The MCP server formats a result after those scopes have ended.
 */
export function attachShowStep(result: IterateResult): IterateResult {
  if (result.action === "triage") {
    const { instructions } = result.triage;
    const step = buildShowStep(result, instructions);
    if (!step) return result;
    return { ...result, triage: { ...result.triage, instructions: [step, ...instructions] } };
  }
  // `cancel` prints no `## Instructions`. The other actions' own steps name no review item.
  const step = result.action === "cancel" ? undefined : buildShowStep(result, []);
  return step ? { ...result, showStep: step } : result;
}

function buildShowStep(result: IterateResult, instructions: string[]): string | undefined {
  // Whole tokens: `rest-thread-1` is not listed just because `rest-thread-12` is.
  const listed = new Set(instructions.join(" ").split(/[\s,`'"]+/));
  const missing = printedBodyIds(result).filter((id) => !listed.has(id));
  if (missing.length === 0) return undefined;
  const url = formatPrUrl(result.repo, result.pr);
  const commands: string[] = [];
  for (let i = 0; i < missing.length; i += SHOW_MAX_IDS) {
    const ids = missing.slice(i, i + SHOW_MAX_IDS).join(",");
    commands.push(`\`${buildPrShepherdCommand(["show", url, "--ids", ids]).text}\``);
  }
  return `If your tool display cut review text above, read what you missed before acting. The steps below do not name these items; pass only the IDs you did not see, fewer at a time if it is cut again: ${commands.join(", then ")}.`;
}
