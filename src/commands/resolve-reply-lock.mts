import type { RepoInfo } from "../github/client.mts";
import type { ResolveResult } from "../comments/resolve.mts";
import { setPendingOps } from "../comments/pending-ops.mts";
import { withPrFileLock } from "../state/pr-file-lock.mts";
import type { ResolveOptions } from "../types.mts";

/** The lock file that serializes `apply review` calls with replies on one PR. */
const REPLY_LOCK_FILE = "review-replies.lock";
/**
 * About 30 seconds. Most MCP hosts end a tool call at about 60 seconds without telling the
 * server, so a longer wait could send replies for a call nobody is waiting on anymore.
 */
const REPLY_LOCK_WAIT = { attempts: 150, retryMs: 200 };

/**
 * Issue 964: replies that name no review and reach GitHub at the same time open reviews side by
 * side and can leave one pending. `fn` spans the pending-review preflight through the last reply,
 * so each `apply review` with replies on this PR starts after the previous one finished.
 */
export function withReplyLock(
  repo: RepoInfo,
  pr: number,
  opts: ResolveOptions,
  fn: () => Promise<ResolveResult>,
): Promise<ResolveResult> {
  return withPrFileLock(
    // The PR's own state directory, so `admin clean` removes a lock a crash left behind. Like all
    // PR state, it follows the reference's casing (see issue 969).
    { owner: repo.owner, repo: repo.name, pr },
    REPLY_LOCK_FILE,
    REPLY_LOCK_WAIT,
    fn,
    () => replyLockBusy(opts),
  );
}

function replyLockBusy(opts: ResolveOptions): ResolveResult {
  const result: ResolveResult = {
    repliedThreads: [],
    resolvedThreads: [],
    minimizedComments: [],
    dismissedReviews: [],
    replyLockBusy: true,
    errors: [
      "Nothing was sent: another `apply review` with replies on this PR was still running after about 30 seconds.",
    ],
    instructions: [
      "Wait for the other `apply review` on this PR to finish, then retry only the pending IDs listed above.",
      "Run `apply review` calls that reply on one PR one at a time, not in parallel.",
    ],
  };
  setPendingOps(result, [
    ...(opts.replyThreadIds ?? []).map((id) => ({ kind: "p" as const, id })),
    ...(opts.resolveThreadIds ?? []).map((id) => ({ kind: "r" as const, id })),
    ...(opts.dismissReviewIds ?? []).map((id) => ({ kind: "d" as const, id })),
    ...(opts.minimizeCommentIds ?? []).map((id) => ({ kind: "m" as const, id })),
  ]);
  return result;
}
