import type {
  RawComment,
  RawPr,
  RawReview,
  RawReviewSummary,
  RawThread,
} from "./batch-raw-types.mts";
import { parseCreatedAt } from "./batch-parser-helpers.mts";

/**
 * The raw event times the ready delay anchors to, read before any visibility, seen-marker or
 * rule filtering: a minimized, outdated, resolved or bot item is still activity on the PR.
 */
export interface RawEventTimes {
  /** Newest head check-suite creation or head-ref force-push. Omitted when the push is unknown. */
  lastPushAtUnix?: number;
  /** Newest comment, thread comment or review. Omitted when there are none. */
  lastFeedbackAtUnix?: number;
  /** Draft-to-ready time; null when the PR was never marked ready; omitted when unknown. */
  readyForReviewAtUnix?: number | null;
}

type Timed = { createdAt?: string | null };

function newest(times: Iterable<string | null | undefined>): number | undefined {
  let latest: number | undefined;
  for (const raw of times) {
    const at = raw ? parseCreatedAt(raw) : 0;
    if (at > 0 && (latest === undefined || at > latest)) latest = at;
  }
  return latest;
}

export function parseRawEventTimes(
  raw: RawPr,
  threads: readonly RawThread[],
  comments: readonly RawComment[],
  reviews: ReadonlyArray<RawReview | RawReviewSummary>,
): RawEventTimes {
  const suites = raw.commits.nodes[0]?.commit.checkSuites;
  // An incomplete suite page may hide a newer suite, so the push time is unknown.
  const suiteAt =
    suites && !suites.pageInfo.hasNextPage ? newest(suites.nodes.map(createdAt)) : undefined;
  const forcePushAt = newest(raw.headRefForcePushes?.nodes.map(createdAt) ?? []);
  const lastPushAtUnix =
    suites?.pageInfo.hasNextPage === true
      ? undefined
      : suiteAt === undefined && forcePushAt === undefined
        ? undefined
        : Math.max(suiteAt ?? 0, forcePushAt ?? 0);
  const lastFeedbackAtUnix = newest([
    ...comments.map(createdAt),
    ...threads.flatMap((thread) => thread.comments.nodes.map(createdAt)),
    ...reviews.map(createdAt),
  ]);
  const readyEvents = raw.readyForReviewEvents?.nodes;
  return {
    ...(lastPushAtUnix !== undefined && { lastPushAtUnix }),
    ...(lastFeedbackAtUnix !== undefined && { lastFeedbackAtUnix }),
    ...(readyEvents && { readyForReviewAtUnix: newest(readyEvents.map(createdAt)) ?? null }),
  };
}

function createdAt(node: Timed): string | null | undefined {
  return node.createdAt;
}
