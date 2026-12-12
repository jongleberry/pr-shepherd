import { joinSections } from "../util/markdown.mts";
import type { CleanResult } from "../commands/clean.mts";

export function formatCleanResult(result: CleanResult): string {
  if (!result.ok) {
    return `Error: ${result.error ?? "unknown error"}`;
  }

  const heading = result.dryRun ? "## Would clean" : "## Cleaned";
  const paths = result.deleted;
  // A real run first moves these into their lowercase paths, so it can remove more than listed.
  const casingMoves = result.casingMoves?.length
    ? `A real run first moves state from older casings into their lowercase paths, so it can remove more than this lists:\n${result.casingMoves.map((p) => `- ${p}`).join("\n")}`
    : null;

  if (result.skipped.length > 0) {
    const label = result.dryRun ? "Nothing to clean (dry-run)" : "Nothing to clean";
    return joinSections([`${label} — ${result.target} does not exist.`, casingMoves]);
  }

  const sections: (string | null)[] = [
    heading,
    paths.map((p) => `- ${p}`).join("\n"),
    result.dryRun
      ? `Would remove ${paths.length} item(s) under ${result.target}`
      : `Removed ${paths.length} item(s) under ${result.target}`,
    casingMoves,
  ];
  return joinSections(sections);
}
