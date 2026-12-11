import type { ShepherdReport } from "../../types/report.mts";
import type { IterateResult, IterateResultBase } from "../../types/iterate.mts";
import { buildEscalateHumanMessage } from "./escalate.mts";

/**
 * Issue 948: while this login holds a pending review on the PR, GitHub adds every reply Shepherd
 * would print to that review, where only this login can see it. The PR is the user's to finish,
 * so iterate escalates instead of printing review work. Unknown (REST) is not a hold. `check`
 * writes no review seen markers on such a tick, so every item shows once the review is gone.
 */
export function pendingReviewResult(
  base: IterateResultBase,
  report: ShepherdReport,
): IterateResult | null {
  const count = report.viewerAuthorization?.viewerPendingReviews ?? 0;
  if (count <= 0) return null;
  const escalation = {
    triggers: ["pending-review" as const],
    unresolvedThreads: [],
    ambiguousComments: [],
    changesRequestedReviews: [],
    suggestion: `This login holds ${count === 1 ? "a pending review" : `${count} pending reviews`} on this PR. GitHub adds every reply from this login to a pending review, where only this login can see it, so Shepherd stops here. Ask the user to submit or discard it on GitHub, then resume shepherding.`,
  };
  return {
    ...base,
    action: "escalate",
    escalate: { ...escalation, humanMessage: buildEscalateHumanMessage(escalation, report.pr) },
  };
}
