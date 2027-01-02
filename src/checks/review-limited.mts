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
 * Whether the check may be set aside once the review limit is known to be reached: CodeRabbit's
 * own queued check, not required. Undefined `requiredContexts` are not fully known, so it waits.
 */
export function canSetAsideForReviewLimit(
  check: ClassifiedCheck,
  requiredContexts: readonly string[] | undefined,
): boolean {
  return (
    isQueuedCodeRabbitCheck(check) &&
    requiredContexts !== undefined &&
    !requiredContexts.some((name) => name.trim() === "CodeRabbit")
  );
}

/**
 * Sets aside CodeRabbit's queued check while its notice says the review limit was reached: no
 * review is running, so there is nothing to wait for. A started review is not `QUEUED` and keeps
 * blocking.
 */
export function setAsideReviewLimited(
  checks: ClassifiedCheck[],
  requiredContexts: () => readonly string[] | undefined,
  comments: () => readonly ClassifyItem[],
): ClassifiedCheck[] {
  if (!checks.some(isQueuedCodeRabbitCheck)) return checks;
  const required = requiredContexts();
  if (!checks.some((check) => canSetAsideForReviewLimit(check, required))) return checks;
  if (codeRabbitReviewState(comments()) !== "limited") return checks;
  return checks.map((check) =>
    canSetAsideForReviewLimit(check, required)
      ? { ...check, category: "ignored", reviewLimited: true }
      : check,
  );
}

/** Names of the checks set aside above. */
export function reviewLimitedNames(checks: readonly ClassifiedCheck[]): string[] {
  return [...new Set(checks.filter((check) => check.reviewLimited).map((check) => check.name))];
}
