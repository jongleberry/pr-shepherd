import type {
  AutoMergeRequestStatus,
  MergeQueueEntryStatus,
  MergeQueueRemovalStatus,
} from "./merge-requirements.mts";

/** The PR head moved after the active auto-merge request or queue entry was requested. */
interface HeadChangeSinceRequest {
  requestedAtUnix: number;
  currentHead: string;
  /** When the current head was pushed. */
  pushedAtUnix: number;
  /** The head at the time of the request; omitted when GitHub does not report it. */
  headAtRequest?: string;
}

export interface MergeQueueReport {
  enabled: boolean;
  inQueue: boolean;
  autoMergeRequest?: AutoMergeRequestStatus;
  entry?: MergeQueueEntryStatus;
  /** Omitted when the head is the one that was requested, or when no request is active. */
  headChangedSinceRequest?: HeadChangeSinceRequest;
  /** A request is active, but the request or push time is unavailable (always on REST). */
  headChangeUnknown?: true;
  latestRemoval?: MergeQueueRemovalStatus;
  checkCommitOid?: string;
  /** GitHub reported more than the first 100 contexts on the queue commit. */
  checksIncomplete?: true;
  /** The current PR head is not a parent of the removed synthetic queue commit. */
  headUpdatedAfterRemoval?: true;
  /** Queue removals since the current head reached the PR; emitted only when above 1. */
  removalsOnHead?: number;
  /**
   * The removed queue commit was built on the base branch's current tip (one of its parents is
   * that tip), so updating the head from the base changes nothing. Omitted when unknown, when the
   * base moved, and for a native stack.
   */
  removalOnBaseTip?: true;
  /** The caller acknowledged this exact native-stack removal on the current head. */
  removalAcknowledged?: true;
}

/**
 * Raw counts of actionable work held back while the PR sits in the merge queue
 * (`actions.work-while-queued` is `false`, the default) — a Shepherd-initiated push
 * or mutation right now would eject the PR. Omitted entirely once every count is
 * zero. Not emitted for checks/annotations/conflicts: those always surface via
 * `triage` immediately regardless of queue membership.
 */
export interface IterateDeferredWork {
  /** Unique review threads across actionable, resolution-only, first-look, and rule-auto-resolve. */
  threads: number;
  /** Unique PR comments across actionable, minimize-queued, and first-look. */
  comments: number;
  changesRequestedReviews: number;
  /** Unique review summaries across the minimize queue, first-look, edited, and (if opted in) surfaced approvals. */
  reviewSummaries: number;
}

/** A held review item no earlier result named or showed. The body is shown only if the PR leaves the queue without merging. */
export interface HeldReviewItem {
  kind: "thread" | "comment" | "review";
  /** For a thread, its newest comment, so a reply counts as new. */
  id: string;
  author: string;
  url?: string;
}
