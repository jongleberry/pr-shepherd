import type { RepoInfo } from "./client.mts";
import { GitHubRequestError } from "./errors.mts";
import { byOthers, newest, type RawEventTimes } from "./event-times.mts";
import type { RestComment, RestReview } from "./rest-feedback-read.mts";
import { readRestPages, restRepoPath } from "./rest-reader-core.mts";
import type { RestSuite } from "./rest-suite-types.mts";

/** The timeline is oldest-first, so a PR with more events than this leaves its newest unread. */
const TIMELINE_MAX_PAGES = 5;

export interface RestTimelineEvent {
  event?: string;
  created_at?: string | null;
}

/**
 * The issue timeline's events, or undefined when it was not fully read: a longer timeline, or a
 * route this server does not answer. Unread events are unknown, never absent.
 */
export async function readRestTimeline(
  pr: number,
  repo: RepoInfo,
): Promise<readonly RestTimelineEvent[] | undefined> {
  try {
    const timeline = await readRestPages<RestTimelineEvent>(
      `${restRepoPath(repo)}/issues/${pr}/timeline`,
      undefined,
      TIMELINE_MAX_PAGES,
    );
    return timeline.truncated ? undefined : timeline.nodes;
  } catch (error) {
    if (error instanceof GitHubRequestError && error.status === 404) return undefined;
    throw error;
  }
}

/**
 * REST counterpart of `parseRawEventTimes`, with the same rules, including the PR's opening as a
 * lower bound on the push time. A review is dated by its
 * submission and an inline comment in a submitted review by that submission. A fully read suite
 * list is required for the push time and a fully read timeline for the force-push and
 * ready-for-review times; without them those stay omitted (unknown).
 */
export function restEventTimes(input: {
  prCreatedAt: string | undefined;
  suites: readonly RestSuite[];
  timeline: readonly RestTimelineEvent[] | undefined;
  issueComments: readonly RestComment[];
  inlineComments: readonly RestComment[];
  reviews: readonly RestReview[];
}): RawEventTimes {
  const { timeline } = input;
  const eventAt = (name: string) =>
    newest((timeline ?? []).filter((e) => e.event === name).map((e) => e.created_at));
  const suiteAt = newest(input.suites.map((suite) => suite.created_at));
  const lastPushAtUnix =
    suiteAt === undefined || timeline === undefined
      ? undefined
      : Math.max(
          suiteAt,
          eventAt("head_ref_force_pushed") ?? 0,
          // A suite is per commit: a PR opened on a tested tip reuses one older than the PR.
          newest([input.prCreatedAt]) ?? 0,
        );
  const submittedAt = new Map(input.reviews.map((review) => [review.id, review.submitted_at]));
  const inlineReviewIds = new Set(input.inlineComments.map((c) => c.pull_request_review_id));
  const lastFeedbackAtUnix = newest([
    ...input.issueComments.filter(othersComment).map((c) => c.created_at),
    ...input.inlineComments
      .filter(othersComment)
      .map((c) => submittedAt.get(c.pull_request_review_id ?? -1) || c.created_at),
    // A bare approval is no activity; an empty review wrapping a thread reply is not either.
    ...input.reviews
      .filter((r) =>
        r.state === "APPROVED"
          ? inlineReviewIds.has(r.id)
          : (r.body ?? "").trim() !== "" && byOthers({ body: r.body ?? "" }),
      )
      .map((r) => r.submitted_at),
  ]);
  return {
    ...(lastPushAtUnix !== undefined && { lastPushAtUnix }),
    ...(lastFeedbackAtUnix !== undefined && { lastFeedbackAtUnix }),
    ...(timeline !== undefined && { readyForReviewAtUnix: eventAt("ready_for_review") ?? null }),
  };
}

/** REST returns `body: null` for an empty comment; it carries no marker. */
function othersComment(comment: RestComment): boolean {
  return byOthers({ body: comment.body ?? "" });
}
