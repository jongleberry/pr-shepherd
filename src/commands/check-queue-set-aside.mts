import { buildProtectedRunIds, classifyChecks, isProtectedCheck } from "../checks/classify.mts";
import { triageFailingChecks } from "../checks/triage.mts";
import type { TriageBudget } from "../checks/triage-budget.mts";
import type { RepoInfo } from "../github/client.mts";
import { toAgentCheck } from "../reporters/agent.mts";
import type { BatchPrData, ClassifiedCheck, TriagedCheck } from "../types.mts";
import { hasQueueRecoveryEvidence } from "./iterate/check-evidence.mts";

/** Check raw outcomes even for locally ignored names. Required workflows cannot be
 * matched to status contexts, so keep their ordinary ejection triage. */
export function canRequeueUnstable(data: BatchPrData, checks: ClassifiedCheck[]): boolean {
  const rules = data.branchRules;
  if (
    !rules ||
    data.requiredContextsIncomplete ||
    rules.requiresWorkflows ||
    data.unreadNodes ||
    data.reviewDecision !== "APPROVED" ||
    data.reviewThreads.some((t) => !t.isResolved)
  )
    return false;
  return requeueChecksPassed(rules.requiredStatusCheckContexts, checks);
}

export function requeueChecksPassed(contexts: string[], checks: ClassifiedCheck[]): boolean {
  // Test protection on the ordinary verdict: an ignored run's success does not replace a
  // protected failure there, and the reclassification below would let it.
  const protectedRuns = buildProtectedRunIds(checks);
  const isBlocking = (check: ClassifiedCheck) =>
    (check.category === "failing" || check.category === "in_progress") &&
    isProtectedCheck(check, protectedRuns);
  if (checks.some(isBlocking)) return false;
  const required = new Set(contexts.map((name) => name.trim()));
  // Ignored runs skip supersession in the ordinary verdict. Recover it before
  // evaluating required names, without changing what the report displays.
  const current = checks.some((c) => c.category === "ignored" && required.has(c.name.trim()))
    ? classifyChecks(checks, { requiredContexts: contexts, applyIgnore: false })
    : checks;
  const passed = new Set<string>();
  for (const check of current) {
    const name = check.name.trim();
    if (!required.has(name)) continue;
    if (check.category === "superseded") {
      // A newer run can supersede a cancelled check before it reports the context itself. Until
      // it passes, an older run's success is not the context's current result.
      if (!current.some((other) => isNewerSuccess(other, check))) return false;
      continue;
    }
    if (check.status !== "COMPLETED" || check.conclusion !== "SUCCESS") return false;
    passed.add(name);
  }
  return passed.size === required.size;
}

/** Whether `other` is a newer passing run of the same check, from the same workflow and event. */
function isNewerSuccess(other: ClassifiedCheck, check: ClassifiedCheck): boolean {
  return (
    other.name.trim() === check.name.trim() &&
    other.workflowId === check.workflowId &&
    other.workflowName === check.workflowName &&
    other.event === check.event &&
    other.status === "COMPLETED" &&
    other.conclusion === "SUCCESS" &&
    Number(other.runId) > Number(check.runId)
  );
}

/**
 * The failed checks of a removed queue commit, triaged for their log excerpts, when the head's
 * first removal on the current base tip may go straight back to the queue. The caller keeps them
 * out of the readiness verdict and reports them with the requeue.
 *
 * Without the queue route a direct merge would skip the failed queue checks. A paused approval
 * gate needs a human, and without one failure that shows a log or an inspectable provider link nothing explains the removal.
 */
export async function setAsideRemovedQueueChecks(input: {
  eligible: boolean;
  /** The base branch requires or uses the merge queue, so the ready action is an enqueue. */
  queueRoute: boolean;
  queueChecks: ClassifiedCheck[];
  removedCommitOid: string | undefined;
  repo: RepoInfo;
  stateKey: { owner: string; repo: string; pr: number };
  triageBudget: TriageBudget;
}): Promise<TriagedCheck[] | undefined> {
  if (!input.eligible || !input.queueRoute) return undefined;
  if (!input.removedCommitOid) return undefined;
  const removed = input.queueChecks.filter(
    (check) => check.scope === "merge_group" && check.commitOid === input.removedCommitOid,
  );
  if (removed.some((check) => check.conclusion === "ACTION_REQUIRED")) return undefined;
  const failing = removed.filter((check) => check.category === "failing");
  if (failing.length === 0) return undefined;
  const triaged = await triageFailingChecks(
    failing,
    input.repo,
    input.stateKey,
    input.triageBudget,
    removed.filter((check) => check.category !== "failing"),
  );
  return triaged.some((check) => hasQueueRecoveryEvidence(toAgentCheck(check)))
    ? triaged
    : undefined;
}
