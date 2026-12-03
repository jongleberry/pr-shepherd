import { parseBranchRules } from "./batch-parsers-rules.mts";
import type { RawSummaryPr } from "./poll-summary-raw.mts";

/** Positive rules remain authoritative even when other branch policy is unavailable. */
export function restQueueRequirement(
  raw: Pick<RawSummaryPr, "baseRef" | "transportUnavailable">,
): boolean | undefined {
  if (parseBranchRules(raw.baseRef).requiresMergeQueue) return true;
  if (
    !raw.baseRef?.rules ||
    raw.baseRef.rules.pageInfo?.hasNextPage !== false ||
    raw.baseRef.branchProtectionRule !== null ||
    raw.transportUnavailable?.some(({ field }) =>
      ["branchProtection", "branchRules"].includes(field),
    )
  )
    return undefined;
  return false;
}

/**
 * A trunk that requires linear history excludes merge commits from a stack's direct merge. Only
 * a positive rule is surfaced: a negative or unreadable policy stays omitted so a row never
 * claims a requirement it did not see. Non-stack GraphQL rows omit it too, since a one-PR merge
 * reads linear history itself.
 */
export function stackLinearHistoryRequirement(
  raw: Pick<RawSummaryPr, "baseRef" | "stack" | "transport">,
): true | undefined {
  if (raw.transport !== "rest" && !raw.stack) return undefined;
  return parseBranchRules(raw.baseRef).requiresLinearHistory ? true : undefined;
}

/**
 * GraphQL reads the complete rules and the queue flag, so a native-stack row states its trunk's
 * queue requirement and the printed stack merge picks the queue or direct route without a guess.
 * Other rows omit it: a one-PR merge reads queue policy itself.
 */
export function graphqlStackQueueRequirement(
  raw: Pick<RawSummaryPr, "baseRef" | "isMergeQueueEnabled" | "stack">,
): boolean | undefined {
  if (!raw.stack || !raw.baseRef) return undefined;
  return parseBranchRules(raw.baseRef).requiresMergeQueue || raw.isMergeQueueEnabled === true;
}
