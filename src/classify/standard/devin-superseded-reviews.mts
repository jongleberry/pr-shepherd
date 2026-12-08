import type { ClassifyRule } from "../types.mts";
import { isBotItem } from "./author.mts";

/**
 * The whole superseded findings summary: Devin's "Newer findings are available below" note, the
 * one-line issue count, and the review badge. A summary without the note (the latest report), or
 * one with any added text, does not match.
 */
const SUPERSEDED =
  /^> \[!NOTE\]\n> \*\*Newer findings are available below\.\*\* Devin Review posted a newer report on this PR, in addition to the findings presented here\.\n\n\*\*Devin Review\*\* found \d+ (?:new )?potential issues?\.\n\n<!-- devin-review-badge-begin -->\n<a href="https:\/\/app\.devin\.ai\/review\/[^"\s]+" target="_blank"><picture>(?:<source [^>\n]*>)*<img [^>\n]*><\/picture><\/a>\n<!-- devin-review-badge-end -->$/;

/**
 * A Devin Review summary that Devin marked as superseded by a newer report. The body holds only
 * an issue count; the findings are its review threads, which stay on the normal review path.
 * Suppress-only: rule-driven minimization does not wait for a review's open threads, and
 * minimizing the review would hide findings that are still open.
 */
const rule: ClassifyRule = (item) => {
  if (!isBotItem(item, ["devin-ai-integration"], ["review-summary"])) return null;
  if (!SUPERSEDED.test(item.body.replace(/\r\n/g, "\n").trim())) return null;
  return { suppress: true, reason: "Devin Review superseded findings summary" };
};

export default rule;
