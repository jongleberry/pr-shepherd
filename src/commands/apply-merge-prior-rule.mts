import type { RestMergeOptions } from "../github/rest-merge.mts";
import type { MergeRequestRecord } from "../state/merge-request.mts";
import { sameMergeOptions } from "./apply-merge-options.mts";
import type { StaleStatus } from "./apply-merge-stale.mts";
import { supersedesUnreadableDefault } from "./apply-merge-supersede.mts";
import { isReplaceableRequest } from "../state/merge-request-replaceable.mts";

/** What GitHub and local state say about the recorded request, read before deciding. */
export interface PriorFacts {
  /** Set when a request `pending` for an older head is not known to be finished, or when a same-head
   * one's terminal status, read after an acknowledged queue removal, could not be recorded. */
  staleStatus?: StaleStatus;
  /** `apply queue-removal` acknowledged a removal of this head after the request was enqueued. */
  removalAcknowledged: boolean;
  /** For an unreadable stack request: every layer below the PR, current and recorded, merged. */
  lowerLayersMerged?: boolean;
}

/**
 * What to do with the recorded request before submitting a new one:
 * - `none`: nothing is recorded.
 * - `replace`: a definite failure, or an enqueue that can no longer land, gives way to a fresh,
 *   fully validated request.
 * - `supersede`: an unreadable request that cannot merge this head is replaced, keeping its UUID.
 *   `membership` still needs a read confirming the PR is standalone; `validation` was proved by
 *   the stack readiness validation that read every lower layer merged.
 * - `refuse-stale`: an older-head request whose outcome is unknown keeps blocking.
 * - `refuse-options`: another request with different options is on record.
 * - `existing`: the same request is on record; replay or resume it.
 */
export type PriorDecision =
  | { kind: "none" }
  | { kind: "replace" }
  | { kind: "supersede"; confirmBy: "membership" | "validation" }
  | { kind: "refuse-stale"; reason: string }
  | { kind: "refuse-options" }
  | { kind: "existing" };

const staleReasons: Record<Exclude<StaleStatus, "unreadable">, string> = {
  pending: "is still pending",
  mismatch: "has a status that does not match it",
  unrecorded: "could not be recorded as finished",
};

/** A stack request can merge lower layers whatever the top head is. */
export function isStackRequest(existing: MergeRequestRecord, options: RestMergeOptions): boolean {
  return Boolean(existing.stackHeads || existing.options.expectedStack || options.expectedStack);
}

/**
 * The one rule for whether a recorded request may give way to `options`. Every path that lets a
 * new request replace an old one goes through here, so each case is one row of
 * `apply-merge-prior.test.mts`. The rule: an old request is replaced only when it is finished, or
 * when what GitHub reports proves it can no longer merge anything; an uncertain one never is.
 */
export function decidePriorRequest(
  existing: MergeRequestRecord | null,
  options: RestMergeOptions,
  facts: PriorFacts,
): PriorDecision {
  if (!existing) return { kind: "none" };
  // The `direct_merge` retry an unreadable `default` request named; both are SHA-guarded on the
  // same head, so a late run of the old one only makes the new one a refused no-op.
  if (supersedesUnreadableDefault(existing, options))
    return { kind: "supersede", confirmBy: "membership" };
  if (facts.staleStatus === "unreadable") {
    // SHA-guarded on a head the PR no longer has, so it cannot merge this head. Off a stack that
    // is enough; on one it may still land lower layers unless all of them are merged.
    if (!isStackRequest(existing, options)) return { kind: "supersede", confirmBy: "membership" };
    return facts.lowerLayersMerged
      ? { kind: "supersede", confirmBy: "validation" }
      : { kind: "refuse-stale", reason: "has an unreadable status" };
  }
  if (facts.staleStatus) return { kind: "refuse-stale", reason: staleReasons[facts.staleStatus] };
  // A failure with the same options replays its outcome rather than resubmitting.
  const replays =
    existing.response?.status === "failed" && sameMergeOptions(existing.options, options);
  if (!replays && isReplaceableRequest(existing, options.requireSha, facts.removalAcknowledged))
    return { kind: "replace" };
  return sameMergeOptions(existing.options, options)
    ? { kind: "existing" }
    : { kind: "refuse-options" };
}
