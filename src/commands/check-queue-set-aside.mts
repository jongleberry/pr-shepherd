import { triageFailingChecks } from "../checks/triage.mts";
import type { TriageBudget } from "../checks/triage-budget.mts";
import type { RepoInfo } from "../github/client.mts";
import { toAgentCheck } from "../reporters/agent.mts";
import type { ClassifiedCheck, TriagedCheck } from "../types.mts";
import { hasQueueRecoveryEvidence } from "./iterate/check-evidence.mts";

/**
 * The failed checks of a removed queue commit, triaged for their log excerpts, when the head's
 * first removal on the current base tip may go straight back to the queue. The caller keeps them
 * out of the readiness verdict and reports them with the requeue.
 *
 * Mirrors the evidence a printed requeue needs: a conflict forces a new head, a paused approval
 * gate needs a human, and without one failure that shows a log or an inspectable provider link
 * nothing explains the removal, so the ordinary ejection triage keeps the checks.
 */
export async function setAsideRemovedQueueChecks(input: {
  eligible: boolean;
  conflicts: boolean;
  queueChecks: ClassifiedCheck[];
  removedCommitOid: string | undefined;
  repo: RepoInfo;
  stateKey: { owner: string; repo: string; pr: number };
  triageBudget: TriageBudget;
}): Promise<TriagedCheck[] | undefined> {
  if (!input.eligible || input.conflicts || !input.removedCommitOid) return undefined;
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
