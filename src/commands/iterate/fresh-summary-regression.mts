import { parseBranchRules, requiredContextsIncomplete } from "../../github/batch-parsers-rules.mts";
import { codeRabbitReviewState } from "../../classify/standard/coderabbit-notices.mts";
import { canSetAsideForReviewLimit } from "../../checks/review-limited.mts";
import {
  classifiedSummaryChecks,
  knownRequiredContexts,
  summaryPrComments,
} from "../../github/poll-summary-checks.mts";
import { requeueChecksPassed } from "../check-queue-set-aside.mts";
import type { PollSummaryChecks } from "../../types.mts";
import { hasNoRelevantChecks } from "../../github/poll-summary-unreported.mts";
import type { RawSummaryPr } from "../../github/poll-summary-raw.mts";

/** Merge states that show the PR left the state its READY report saw. */
const LEFT_CLEAN_STATES = new Set(["UNSTABLE", "DIRTY", "BEHIND"]);

/**
 * Why the fresh read taken just before a READY is certified contradicts that READY report, or
 * `undefined` when it does not. Only evidence the next full check will also see counts: a
 * relevant check still running (except a known optional job revalidated for an UNSTABLE requeue,
 * or a queued review-limited check whose notice the summary did not read), a running Actions
 * suite with no relevant check, or a merge state that changed to `UNSTABLE`, `DIRTY` or
 * `BEHIND`. Failing checks, unreported required checks and a transient `UNKNOWN` are left to the
 * next full check, and so is anything the summary cannot confirm (an unavailable read,
 * incomplete pages), so a summary that merely disagrees with the one-PR check cannot hold a PR
 * until the stall timeout.
 */
export function freshSummaryRegression(
  raw: RawSummaryPr,
  checks: PollSummaryChecks,
  reportMergeStateStatus: string,
  requeueIgnored?: string[],
  reviewLimited?: string[],
): string | undefined {
  if (
    (checks.inProgress ?? 0) > 0 &&
    !(
      reportMergeStateStatus === "UNSTABLE" &&
      raw.mergeStateStatus === "UNSTABLE" &&
      requeueIgnored &&
      !checks.incomplete &&
      !raw.isInMergeQueue &&
      onlyOptionalPending(raw, requeueIgnored)
    ) &&
    !(reviewLimited && onlyUnseenReviewLimit(raw, reviewLimited))
  )
    return "a relevant check is queued or in progress";
  if (checks.actionsWorkflowInProgress === true && hasNoRelevantChecks(checks)) {
    return "an Actions workflow suite is still running";
  }
  if (
    raw.mergeStateStatus !== reportMergeStateStatus &&
    LEFT_CLEAN_STATES.has(raw.mergeStateStatus)
  ) {
    return `the merge state changed to ${raw.mergeStateStatus}`;
  }
  return undefined;
}

/**
 * The summary reads only the newest comments, so it can miss the review-limit notice the full
 * check just read. It cannot then contradict that check about a reviewer that is still queued.
 * A notice it does see is newer evidence and counts.
 */
function onlyUnseenReviewLimit(raw: RawSummaryPr, reviewLimited: string[]): boolean {
  const required = knownRequiredContexts(raw);
  return (
    raw.comments.pageInfo.hasPreviousPage &&
    codeRabbitReviewState(summaryPrComments(raw)) === undefined &&
    classifiedSummaryChecks(raw).every(
      (check) =>
        check.category !== "in_progress" ||
        (reviewLimited.includes(check.name) && canSetAsideForReviewLimit(check, required)),
    )
  );
}

function onlyOptionalPending(raw: RawSummaryPr, ignored: string[]): boolean {
  if (requiredContextsIncomplete(raw.baseRef)) return false;
  const rules = parseBranchRules(raw.baseRef);
  const contexts = rules.requiredStatusCheckContexts;
  const checks = classifiedSummaryChecks(raw, contexts);
  return (
    !rules.requiresWorkflows &&
    requeueChecksPassed(contexts, checks) &&
    checks.every((check) => check.category !== "in_progress" || ignored.includes(check.name))
  );
}
