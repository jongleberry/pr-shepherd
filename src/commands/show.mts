import { EXIT, ShepherdError } from "../exit-codes.mts";
import { getCurrentPrNumber, getRepoInfo } from "../github/client.mts";
import { fetchReviewItems } from "../github/review-items.mts";
import type { GlobalOptions } from "../types.mts";
import type { ShowResult } from "../types/show.mts";

/** GitHub's `nodes(ids:)` limit. */
export const SHOW_MAX_IDS = 100;

interface ShowOptions extends GlobalOptions {
  ids: readonly string[];
}

/**
 * Print review items again by ID, in full. Read-only: it writes no seen marker, so it never
 * changes what a later tick shows.
 */
export async function runShow(opts: ShowOptions): Promise<ShowResult> {
  const ids = [...new Set(opts.ids)];
  if (ids.length === 0 || ids.length > SHOW_MAX_IDS) {
    throw new ShepherdError(`show takes 1 to ${SHOW_MAX_IDS} IDs, got ${ids.length}.`, EXIT.USAGE);
  }
  const repo = opts.targetRepository ?? (await getRepoInfo());
  const pr = opts.prNumber ?? (await getCurrentPrNumber());
  if (pr === null) {
    throw new ShepherdError(
      "No open PR found for current branch. Pass a PR number explicitly.",
      EXIT.UNAVAILABLE,
    );
  }
  const found = await fetchReviewItems(pr, repo, ids);
  const notFound = ids.filter((_, index) => found[index] === null);
  return {
    pr,
    repo: `${repo.owner}/${repo.name}`,
    items: found.filter((item) => item !== null),
    ...(notFound.length > 0 && { notFound }),
  };
}
