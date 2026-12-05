import type { ClassifyRule } from "../types.mts";
import { isBotItem } from "./author.mts";

/**
 * The whole "No Issues Found" report: heading, one fixed sentence, the review badge, and an
 * optional summary marker. A report that found issues, or any added text, does not match.
 */
const NO_ISSUES =
  /^## ✅ Devin Review: No Issues Found\n\nDevin Review analyzed this PR and found no bugs or issues to report\.\n\n<!-- devin-review-badge-begin -->\n<a href="https:\/\/app\.devin\.ai\/review\/[^"\s]+" target="_blank"><picture>(?:<source [^>\n]*>)*<img [^>\n]*><\/picture><\/a>\n<!-- devin-review-badge-end -->(?:\n\n<!-- devin-review-summary -->)?$/;

/**
 * Devin Review's no-issues report, posted as a review or a conversation comment. It states that
 * the review found nothing, so it has no inline comments to leave open when it is minimized.
 */
const rule: ClassifyRule = (item) => {
  if (!isBotItem(item, ["devin-ai-integration"], ["review-summary", "pr-comment"])) return null;
  if (!NO_ISSUES.test(item.body.replace(/\r\n/g, "\n").trim())) return null;
  return { autoResolve: true, suppress: true, reason: "Devin Review no-issues report" };
};

export default rule;
