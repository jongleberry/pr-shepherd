import type { IterateResultBase, ShepherdReport } from "../../types.mts";
import { ruleAutoResolveFromReport } from "../rule-auto-resolve-format.mts";
import {
  buildActiveChecks,
  buildRelevantChecks,
  buildSummary,
  buildSuppressedCheckFields,
} from "./helpers.mts";

export function buildIterateBase(
  report: ShepherdReport,
  readyState: { isReady: boolean; shouldCancel: boolean; remainingSeconds: number },
): IterateResultBase {
  const ruleAutoResolve = ruleAutoResolveFromReport(report);
  return {
    pr: report.pr,
    repo: report.repo,
    ...(report.headSha && { headSha: report.headSha }),
    ...(report.transport && { transport: report.transport }),
    ...(report.transportReason && { transportReason: report.transportReason }),
    ...(report.transportUnavailable?.length && {
      transportUnavailable: report.transportUnavailable,
    }),
    status: report.status,
    state: report.mergeStatus.state,
    mergeStateStatus: report.mergeStatus.mergeStateStatus,
    mergeStatus: report.mergeStatus.status,
    reviewDecision: report.mergeStatus.reviewDecision,
    blockingBotReviewInProgress: report.mergeStatus.blockingBotReviewInProgress,
    isDraft: report.mergeStatus.isDraft,
    shouldCancel: readyState.shouldCancel,
    // A countdown runs only in a clean ready state; elsewhere the helper still reports the full
    // delay, which no reader should take for a running timer (issue 970).
    remainingSeconds: readyState.isReady ? readyState.remainingSeconds : 0,
    summary: buildSummary(report),
    baseBranch: report.baseBranch,
    branchProtection: report.branchProtection,
    mergeRequirements: report.mergeStatus.mergeRequirements,
    checks: buildRelevantChecks(report),
    inProgressChecks: buildActiveChecks(report),
    ...buildSuppressedCheckFields(report),
    activity: report.activity,
    mergeQueue: report.mergeQueue,
    ...(report.unreportedRequiredChecks &&
      report.unreportedRequiredChecks.length > 0 && {
        unreportedRequiredChecks: report.unreportedRequiredChecks,
      }),
    ...(report.trunkBehindBy !== undefined &&
      report.trunkBehindBy > 0 && { trunkBehindBy: report.trunkBehindBy }),
    ...(report.baseBehindBy !== undefined &&
      report.baseBehindBy > 0 && { baseBehindBy: report.baseBehindBy }),
    ...(report.fingerprintReused === true && { fingerprintReused: true as const }),
    ...(ruleAutoResolve && { ruleAutoResolve }),
  };
}
