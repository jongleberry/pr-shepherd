import type {
  RawComment,
  RawPr,
  RawReview,
  RawReviewSummary,
  RawThread,
} from "./batch-raw-types.mts";
import { parseCreatedAt } from "./batch-parser-helpers.mts";
import { hasPrShepherdMarker } from "../comments/marker.mts";

/**
 * The raw event times the ready delay anchors to, read before any visibility, seen-marker or
 * rule filtering: a minimized, outdated, resolved or bot item is still activity on the PR.
 */
export interface RawEventTimes {
  /**
   * Newest head check-suite creation, raised by a later force-push or by the PR's opening (a suite
   * is per commit, so a PR opened on a tested tip reuses an older one). Omitted with no suite.
   */
  lastPushAtUnix?: number;
  /** Newest comment, thread comment or review. Omitted when there are none. */
  lastFeedbackAtUnix?: number;
  /** Draft-to-ready time; null when the PR was never marked ready; omitted when unknown. */
  readyForReviewAtUnix?: number | null;
}

type Timed = { createdAt?: string | null };

export function newest(times: Iterable<string | null | undefined>): number | undefined {
  let latest: number | undefined;
  for (const raw of times) {
    const at = raw ? parseCreatedAt(raw) : 0;
    if (at > 0 && (latest === undefined || at > latest)) latest = at;
  }
  return latest;
}

/**
 * `approved` reviews count only when they left inline comments: a bare approval is not activity
 * anyone needs a quiet period for. Comments Shepherd posted itself (its marker) do not count. A review is dated by its submission and a thread comment by its
 * publication, since a pending review's items are created when it was started.
 */
export function parseRawEventTimes(
  raw: RawPr,
  threads: readonly RawThread[],
  comments: readonly RawComment[],
  reviews: ReadonlyArray<RawReview | RawReviewSummary>,
  approved: readonly RawReviewSummary[],
): RawEventTimes {
  const suites = raw.commits.nodes[0]?.commit.checkSuites;
  // An incomplete suite page may hide a newer suite. A head without a suite has no known push:
  // the latest force-push may have produced an earlier head.
  const suiteAt =
    suites && !suites.pageInfo.hasNextPage ? newest(suites.nodes.map(createdAt)) : undefined;
  const forcePushes = raw.headRefForcePushes;
  const forcePushAt = newest(forcePushes?.nodes.map(createdAt) ?? []);
  // An unreadable force-push may be the one that put an older head (and its old suite) back.
  const lastPushAtUnix =
    suiteAt === undefined || forcePushes?.pageInfo?.hasNextPage
      ? undefined
      : Math.max(suiteAt, forcePushAt ?? 0, newest([raw.createdAt]) ?? 0);
  const threadComments = threads.flatMap((thread) => thread.comments.nodes);
  const inlineReviewIds = new Set(threadComments.map((c) => c.pullRequestReview?.id));
  const lastFeedbackAtUnix = newest([
    ...comments.filter(byOthers).map(createdAt),
    ...threadComments.filter(byOthers).map((c) => c.publishedAt || c.createdAt),
    // A review's own time counts for its text; its inline comments count through the threads.
    // Without this, the empty review GitHub wraps around a Shepherd reply would count.
    ...reviews
      .filter((r) => r.body.trim() !== "" && byOthers(r))
      .map((r) => r.submittedAt || r.createdAt),
    ...approved.filter((r) => inlineReviewIds.has(r.id)).map((r) => r.submittedAt || r.createdAt),
  ]);
  const readyEvents = raw.readyForReviewEvents?.nodes;
  return {
    ...(lastPushAtUnix !== undefined && { lastPushAtUnix }),
    ...(lastFeedbackAtUnix !== undefined && { lastFeedbackAtUnix }),
    ...(readyEvents && { readyForReviewAtUnix: newest(readyEvents.map(createdAt)) ?? null }),
  };
}

/** Shepherd's own replies and comments carry its marker and are not activity it waits out. */
export function byOthers(node: { body: string }): boolean {
  return !hasPrShepherdMarker(node.body);
}

function createdAt(node: Timed): string | null | undefined {
  return node.createdAt;
}
