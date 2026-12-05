import type { ClassifyRule } from "../types.mts";
import { isBotItem } from "./author.mts";
import coderabbitNotices from "./coderabbit-notices.mts";

/** CodeRabbit marks its one per-PR summary comment with this header, after an optional version marker. */
const SUMMARY_MARKER =
  /^(?:<!-- coderabbit-ai-generated:\S* -->\s*)?<!-- This is an auto-generated comment: summarize by coderabbit\.ai -->/;

/**
 * CodeRabbit's per-PR summary ("walkthrough") conversation comment, whatever sections it holds:
 * the walkthrough, change type, merge and security risk, approval status, review info, usage
 * receipts, tool warnings, and the finishing-touch and Autofix checkboxes. CodeRabbit posts its
 * findings as review threads and review summaries, which stay on the normal review path. A summary
 * comment that `coderabbit-notices` matches is left to that rule.
 */
const rule: ClassifyRule = (item) => {
  if (!isBotItem(item, ["coderabbitai"], ["pr-comment"])) return null;
  if (!SUMMARY_MARKER.test(item.body.replace(/\r\n/g, "\n").trim())) return null;
  if (coderabbitNotices(item) != null) return null;
  return { autoResolve: true, suppress: true, reason: "CodeRabbit walkthrough summary comment" };
};

export default rule;
