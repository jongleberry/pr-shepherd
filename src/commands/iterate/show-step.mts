import { buildPrShepherdCommand } from "../../cli/runner.mts";
import { formatPrUrl } from "../../pr-reference.mts";
import type { IterateResult } from "../../types.mts";
import { SHOW_MAX_IDS } from "../show.mts";

interface Item {
  id: string;
  body?: string;
}

/** IDs of the review items whose text this result prints, in the order the sections print them. */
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
 * Adds a leading step that names every printed body whose ID no other step carries. A tool display
 * that cuts the output keeps `## Instructions`, so this is the only place those IDs survive.
 */
export function withShowStep(result: IterateResult, instructions: string[]): string[] {
  // Whole tokens: `rest-thread-1` is not listed just because `rest-thread-12` is.
  const listed = new Set(instructions.join(" ").split(/[\s,`'"]+/));
  const missing = printedBodyIds(result).filter((id) => !listed.has(id));
  if (missing.length === 0) return instructions;
  const url = formatPrUrl(result.repo, result.pr);
  const commands: string[] = [];
  for (let i = 0; i < missing.length; i += SHOW_MAX_IDS) {
    const ids = missing.slice(i, i + SHOW_MAX_IDS).join(",");
    commands.push(`\`${buildPrShepherdCommand(["show", url, "--ids", ids]).text}\``);
  }
  return [
    `If your tool display cut review text above, read what you missed before acting. The steps below do not name these items: ${commands.join(", then ")}.`,
    ...instructions,
  ];
}
