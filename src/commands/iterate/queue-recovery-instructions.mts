/** Instruction text for a PR that GitHub removed from the merge queue after failed checks. */

import type { AgentCheck, ShepherdReport } from "../../types.mts";
import {
  configuredBranchUpdate,
  NEVER_MERGE_OTHER,
  updateHeadFromLatestBase,
} from "./branch-update.mts";
import { playbookPointer } from "../playbook-pointer.mts";

/** Which recovery command, if any, Shepherd printed for a failure that does not reproduce. */
export type QueueEjectionRecovery = "requeue" | "acknowledge" | "none";

/** The removed queue commit whose failed checks this tick surfaces, if the removal is current. */
export function currentEjectionCommit(
  report: ShepherdReport,
  checks: AgentCheck[],
): string | undefined {
  const queue = report.mergeQueue;
  const commit = queue?.latestRemoval?.beforeCommitOid;
  if (!commit || queue.inQueue || queue.headUpdatedAfterRemoval) return undefined;
  return checks.some((check) => check.scope === "merge_group" && check.commitOid === commit)
    ? commit
    : undefined;
}

/** The ejection step after failing-check triage; points at a stack route already printed. */
export function queueEjectionSteps(
  recovery: QueueEjectionRecovery | undefined,
  stackRebase: string | undefined,
  routePrinted: boolean,
  hasElsewhere = false,
  onBaseTip = false,
): string[] {
  if (!recovery) return [];
  const route = stackRebase && routePrinted ? "use the stack route printed above." : stackRebase;
  return [buildQueueEjectionInstruction(recovery, route, hasElsewhere, onBaseTip)];
}

/**
 * The trigger, update route, and command guard; the fixed procedure lives in the playbook.
 * A printed command implies a `failed_checks` removal. Without one, the agent reads the raw
 * removal reason, since a person's dequeue must not be undone by a branch update.
 */
function buildQueueEjectionInstruction(
  recovery: QueueEjectionRecovery,
  stackRoute?: string,
  hasElsewhere = false,
  onBaseTip = false,
): string {
  const method = configuredBranchUpdate();
  // The update gives a fresh base to test against. It is satisfied, not blocked, when the head
  // already sits on the base tip: a requeue rebuilds the same queue commit, so an update tests nothing new.
  const updateClause = stackRoute
    ? `update the stack from the latest base first: ${stackRoute}`
    : `${updateHeadFromLatestBase(method)} first. ${NEVER_MERGE_OTHER} The update gives the failure a fresh base to reproduce on; if the head already contains the base tip, it is satisfied, so do not retry it.`;
  const elsewhere = hasElsewhere
    ? " Check `Same workflow elsewhere` under `## Failing checks` for recent runs of this workflow on the default branch and other merge-queue entries."
    : "";
  // The removed queue commit was built on the current base tip, so an update would change
  // nothing: the same head on the same base tests the same tree.
  const update = onBaseTip
    ? "The removed queue commit was built on the current base tip, so no branch update is needed: requeueing this head rebuilds the same queue commit on the same base."
    : recovery === "none"
      ? `If the \`**queue removal**\` reason shows GitHub removed the entry itself, ${updateClause} If a person may have dequeued the PR, skip that update unless a conflict step above requires it.`
      : `${updateClause.charAt(0).toUpperCase()}${updateClause.slice(1)}`;
  const reproduce = onBaseTip
    ? "only if the failing job shows the failure does not come from this PR's code, no code change altered the head, and no other blocker remains."
    : "only if the failure does not reproduce on the updated head, neither the update nor a code change altered the head, and no other blocker remains.";
  const guard =
    recovery === "requeue"
      ? `Run \`requeue:\` ${reproduce} If gh reports auto-merge is disabled, run \`requeue API fallback:\` instead.`
      : recovery === "acknowledge"
        ? `Run \`acknowledge queue removal:\` ${reproduce}`
        : "Shepherd printed no queue command for this session, so do not enqueue the PR.";
  return `Triage the merge-queue ejection before any requeue.${elsewhere} ${update} ${guard} ${playbookPointer("Merge queue ejection")}`;
}
