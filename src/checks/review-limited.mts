import { codeRabbitReviewState } from "../classify/standard/coderabbit-notices.mts";
import type { ClassifyItem } from "../classify/types.mts";
import type { ClassifiedCheck } from "../types.mts";

/** CodeRabbit's own check run. It has no Actions run, unlike a workflow job of the same name. */
function isQueuedCodeRabbitCheck(check: ClassifiedCheck): boolean {
  return (
    check.category === "in_progress" &&
    check.status === "QUEUED" &&
    check.name.trim() === "CodeRabbit" &&
    check.runId == null &&
    check.scope === undefined
  );
}

/**
 * Sets aside CodeRabbit's queued check while its notice says the review limit was reached: no
 * review is running, so there is nothing to wait for. A started review is not `QUEUED` and keeps
 * blocking. `requiredContexts` is undefined when they are not fully known, and the check waits.
 */
export function setAsideReviewLimited(
  checks: ClassifiedCheck[],
  requiredContexts: () => readonly string[] | undefined,
  comments: () => readonly ClassifyItem[],
): ClassifiedCheck[] {
  if (!checks.some(isQueuedCodeRabbitCheck)) return checks;
  const required = requiredContexts();
  if (!required || required.some((name) => name.trim() === "CodeRabbit")) return checks;
  if (codeRabbitReviewState(comments()) !== "limited") return checks;
  return checks.map((check) =>
    isQueuedCodeRabbitCheck(check) ? { ...check, category: "ignored", reviewLimited: true } : check,
  );
}

/** Names of the checks set aside above. */
export function reviewLimitedNames(checks: readonly ClassifiedCheck[]): string[] {
  return [...new Set(checks.filter((check) => check.reviewLimited).map((check) => check.name))];
}
