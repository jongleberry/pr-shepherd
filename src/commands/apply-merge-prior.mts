import type { RepoInfo } from "../github/client.mts";
import type { RestMergeOptions } from "../github/rest-merge.mts";
import type { MergeRequestRecord } from "../state/merge-request.mts";
import { lowerLayersMerged, readStaleStatus } from "./apply-merge-stale.mts";
import { StackNotReadyError } from "./rest-stack-merge-readiness.mts";
import {
  decidePriorRequest,
  isStackRequest,
  type PriorDecision,
  type PriorFacts,
} from "./apply-merge-prior-rule.mts";
import {
  acknowledgedQueueRemoval,
  refreshRemovedPendingRequest,
  supersedesUnreadableDefault,
} from "./apply-merge-supersede.mts";
import type { StackLayerHead } from "./stack-lower-heads.mts";

type Key = { owner: string; repo: string; pr: number };

/**
 * Read what `decidePriorRequest` needs, then decide. Only an unreadable stack request runs
 * `validate` here, because only it needs the stack's lower layers; those heads are returned in
 * `validated` so the caller does not read them again.
 */
export async function assessPriorRequest(
  repo: RepoInfo,
  key: Key,
  existing: MergeRequestRecord | null,
  options: RestMergeOptions,
  validate: () => Promise<StackLayerHead[] | undefined>,
): Promise<{
  record: MergeRequestRecord | null;
  decision: PriorDecision;
  removalAcknowledged: boolean;
  validated?: { heads: StackLayerHead[] | undefined };
}> {
  if (supersedesUnreadableDefault(existing, options))
    return {
      record: existing,
      decision: decidePriorRequest(existing, options, { removalAcknowledged: false }),
      removalAcknowledged: false,
    };
  const stale = await readStaleStatus(repo, key, existing, options);
  let { record, staleStatus } = stale;
  if (!staleStatus) {
    const refreshed = await refreshRemovedPendingRequest(repo, key, record, options);
    record = refreshed.record;
    if (refreshed.unrecorded) staleStatus = "unrecorded";
  }
  const facts: PriorFacts = {
    ...(staleStatus && { staleStatus }),
    removalAcknowledged: await acknowledgedQueueRemoval(key, record, options),
  };
  let validated: { heads: StackLayerHead[] | undefined } | undefined;
  if (staleStatus === "unreadable" && record && isStackRequest(record, options)) {
    // A stack that fails validation cannot be shown spent; keep the stale refusal, whose rerun
    // advice still holds, rather than trading it for a validation refusal. A GitHub read failure
    // (access, rate limit, outage, an unverifiable READY receipt) still throws, keeping its own exit code.
    try {
      validated = { heads: await validate() };
      facts.lowerLayersMerged = lowerLayersMerged(key.pr, validated.heads, record);
    } catch (error) {
      if (!(error instanceof StackNotReadyError)) throw error;
      validated = undefined;
      facts.lowerLayersMerged = false;
    }
  }
  return {
    record,
    decision: decidePriorRequest(record, options, facts),
    removalAcknowledged: facts.removalAcknowledged,
    ...(validated && { validated }),
  };
}
