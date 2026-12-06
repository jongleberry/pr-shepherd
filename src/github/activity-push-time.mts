import { newest } from "./event-times.mts";
import { GitHubRequestError } from "./errors.mts";
import { readRestPages, restRepoPath } from "./rest-reader-core.mts";
import { EXIT } from "../exit-codes.mts";

/** The head a push time is asked about. `repo` is the head repository's `owner/name`; null when deleted. */
interface ActivityHead {
  repo: string | null;
  ref: string;
  oid: string;
}

interface ActivityEntry {
  activity_type?: string;
  after?: string;
  timestamp?: string;
}

/** The activity types that move a branch tip to `after`. */
const TIP_MOVES = new Set(["push", "force_push", "branch_creation"]);

/**
 * When the head was pushed, from the repository Activity API's entries (newest first): the
 * timestamp of the newest tip move, but only when it landed the current head. Null (unknown) when
 * that entry is another commit (GitHub lag or an inconsistency) or the page has no tip move.
 */
function activityPushAt(entries: readonly unknown[], headOid: string): number | null {
  const latest = entries.find(
    (entry): entry is ActivityEntry =>
      typeof entry === "object" &&
      entry !== null &&
      TIP_MOVES.has((entry as ActivityEntry).activity_type ?? ""),
  );
  return (latest?.after === headOid ? newest([latest.timestamp]) : undefined) ?? null;
}

/**
 * Reads one page of the head repository's activity for the head branch, through the conditional
 * REST reader. Null (unknown) when the head repository is gone or the read is refused: a private
 * fork the token cannot read answers 404 or a permission 403. Other failures propagate.
 */
async function readHeadPushAt(head: ActivityHead): Promise<number | null> {
  const [owner, name] = head.repo?.split("/") ?? [];
  if (!owner || !name) return null;
  const ref = encodeURIComponent(`refs/heads/${head.ref}`);
  try {
    const page = await readRestPages<unknown>(
      `${restRepoPath({ owner, name })}/activity?ref=${ref}`,
      undefined,
      1,
    );
    return activityPushAt(page.nodes, head.oid);
  } catch (error) {
    if (
      error instanceof GitHubRequestError &&
      (error.status === 404 || (error.status === 403 && error.exitCode === EXIT.NOPERM))
    )
      return null;
    throw error;
  }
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
