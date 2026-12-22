import { newest } from "./event-times.mts";
import { GitHubRequestError } from "./errors.mts";
import { readRestPages, restRepoPath } from "./rest-reader-core.mts";

/** The head a push time is asked about. `repo` is the head repository's `owner/name`; null when deleted. */
interface ActivityHead {
  repo: string | null;
  ref: string;
  oid: string;
}

interface ActivityEntry {
  activity_type?: string;
  before?: string;
  after?: string;
  timestamp?: string;
}

/** The activity types that move a branch tip to `after`. */
const PUSHES: ReadonlySet<string> = new Set(["push", "force_push", "branch_creation"]);
/** Also pull requests merged into the branch, which change what a pending merge would land. */
const TIP_MOVES: ReadonlySet<string> = new Set([...PUSHES, "pr_merge", "merge_queue_merge"]);

/**
 * Reads the branch's tip moves (newest first) from one page of the head repository's activity,
 * through the conditional REST reader. Null (unknown) when the head repository is gone, the
 * request fails (a private fork the token cannot read answers 404 or 403, and a transient 5xx
 * must not fail an otherwise complete snapshot), the page has no tip move, or the newest one
 * landed another commit than the current head (GitHub lag or an inconsistency).
 */
async function readTipMoves(
  head: ActivityHead,
  types: ReadonlySet<string>,
): Promise<{ moves: ActivityEntry[]; truncated: boolean } | null> {
  const [owner, name] = head.repo?.split("/") ?? [];
  if (!owner || !name) return null;
  try {
    const ref = encodeURIComponent(`refs/heads/${head.ref}`);
    const page = await readRestPages<unknown>(
      `${restRepoPath({ owner, name })}/activity?ref=${ref}`,
      undefined,
      1,
    );
    const moves = page.nodes.filter(
      (entry): entry is ActivityEntry =>
        typeof entry === "object" &&
        entry !== null &&
        types.has((entry as ActivityEntry).activity_type ?? ""),
    );
    return moves[0]?.after === head.oid ? { moves, truncated: page.truncated === true } : null;
  } catch (error) {
    if (error instanceof GitHubRequestError) return null;
    throw error;
  }
}

/**
 * When the head was pushed: the timestamp of the newest tip move. Unknown falls back to the
 * ready-delay marker, so it can only lengthen the delay.
 */
async function readHeadPushAt(head: ActivityHead): Promise<number | null> {
  const read = await readTipMoves(head, PUSHES);
  return newest([read?.moves[0]?.timestamp]) ?? null;
}

/**
 * How the head branch moved after `sinceUnix`: `false` when it did not, otherwise when the current
 * head was pushed and the head it replaced at that time (when the page reaches back to it). Null
 * when unknown.
 */
export async function readHeadMoveSince(
  head: ActivityHead,
  sinceUnix: number,
): Promise<{ pushedAtUnix: number; previousOid?: string } | false | null> {
  const read = await readTipMoves(head, TIP_MOVES);
  const pushedAtUnix = newest([read?.moves[0]?.timestamp]);
  if (read === null || pushedAtUnix === undefined) return null;
  const { moves, truncated } = read;
  // The oldest move after the time replaced the head that was current at that time.
  const first = moves.findLast((move) => (newest([move.timestamp]) ?? 0) > sinceUnix);
  if (first === undefined) return false;
  // Older moves after the time may be on the next page, so the head at that time is not known.
  if (truncated && first === moves.at(-1)) return { pushedAtUnix };
  if (first.before === head.oid) return false;
  // A branch creation has no replaced head: GitHub reports an all-zero object id.
  const previousOid = first.before && !/^0+$/.test(first.before) ? first.before : undefined;
  return { pushedAtUnix, ...(previousOid && { previousOid }) };
}

/**
 * Combines the suite/force-push/PR-creation push time with the activity time: the activity only
 * raises the push time, or makes it unknown (null). `undefined` means it was not read.
 */
function pushTimeWithActivity(
  existing: number | undefined,
  activityAt: number | null | undefined,
): number | undefined {
  if (activityAt === undefined) return existing;
  return activityAt === null || existing === undefined ? undefined : Math.max(existing, activityAt);
}

/** Applies the activity time to a parsed snapshot (the GraphQL transport reads it after parsing). */
export async function applyActivityPushTime(data: {
  headRepoWithOwner: string | null;
  headRefName: string;
  headRefOid: string;
  lastPushAtUnix?: number;
}): Promise<void> {
  const at = await readHeadPushAt({
    repo: data.headRepoWithOwner,
    ref: data.headRefName,
    oid: data.headRefOid,
  });
  const pushed = pushTimeWithActivity(data.lastPushAtUnix, at);
  if (pushed === undefined) delete data.lastPushAtUnix;
  else data.lastPushAtUnix = pushed;
}
