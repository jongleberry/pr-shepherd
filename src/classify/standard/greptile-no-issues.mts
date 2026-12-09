import type { ClassifyRule } from "../types.mts";
import { isBotItem } from "./author.mts";

/**
 * Greptile's summary comment when the review found nothing: the `greptile_summary` marker, one
 * verdict sentence that the PR (or "this documentation-only change") appears safe to merge, the
 * Retrigger / View-in-Greptile badge paragraph, and the "Reviews (N) · Last reviewed commit"
 * footer. Greptile posts the verdict behind a `<!-- greptile-impact-verdict -->` placeholder and
 * edits in the bold `[<Level> impact]` tag seconds later, so both forms match. A summary that
 * adds anything, such as "with non-blocking concerns" or "Fix … before merging", keeps it visible.
 */
const NO_ISSUES =
  /^<!-- greptile_summary -->\n\n(?:\*\*\[[A-Z][a-z]+ impact\]\*\*|<!-- greptile-impact-verdict -->) (?:The PR|This [a-z-]+ change) appears safe to merge(?:; no actionable issues were found)?\.\n\n<p>(?:<a href="https:\/\/app\.greptile\.com\/[^"\n]*">(?:(?!<\/a>)[^\n])*<\/a>)+<br clear="all"><\/p>\n\n<sub>Reviews \(\d+\) · Last reviewed commit: [^\n]*<\/sub>$/;

/** Greptile's no-findings summary comment, in its placeholder and final forms. */
const rule: ClassifyRule = (item) => {
  if (!isBotItem(item, ["greptile-apps"], ["pr-comment"])) return null;
  if (!NO_ISSUES.test(item.body.trim())) return null;
  return { autoResolve: true, suppress: true, reason: "Greptile no-issues summary" };
};

export default rule;
