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
 * Mirrors what a printed requeue needs: a merge state other than `CLEAN` (behind, blocked on a
 * review, a conflict) is not one the queue accepts, and without the queue route the ready action
 * would be a direct merge that skips the failed queue checks, so those keep the ordinary ejection
 * triage. A paused approval gate needs a human, and without one failure that shows a log or an
 * inspectable provider link nothing explains the removal.
 */
export async function setAsideRemovedQueueChecks(input: {
  eligible: boolean;
  /** GitHub's merge state; only `CLEAN` is a PR the queue will accept again. */
  mergeState: string;
  /** The base branch requires or uses the merge queue, so the ready action is an enqueue. */
  queueRoute: boolean;
  queueChecks: ClassifiedCheck[];
  removedCommitOid: string | undefined;
  repo: RepoInfo;
  stateKey: { owner: string; repo: string; pr: number };
  triageBudget: TriageBudget;
}): Promise<TriagedCheck[] | undefined> {
  if (!input.eligible || input.mergeState !== "CLEAN" || !input.queueRoute) return undefined;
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
