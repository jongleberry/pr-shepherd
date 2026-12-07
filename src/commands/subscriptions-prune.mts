import { deleteSubscription, listSubscriptions } from "../events/gh-subscriptions.mts";
import { spawnGh } from "../events/gh-spawn.mts";
import type { GhSpawn } from "../events/gh-output.mts";
import { EXIT, ShepherdError } from "../exit-codes.mts";
import { prKey, readPrStates, type PrRef } from "../github/pr-states.mts";

export interface PruneScope {
  owner: string;
  repo?: string;
}

interface SubscriptionRef {
  repo: string;
  pr: number;
  id: string;
}

export interface PruneResult {
  deleted: SubscriptionRef[];
  /** Subscriptions in scope left in place: on open PRs, or on PRs this account cannot read. */
  kept: number;
  /** Subscriptions on a merged or closed PR that `gh` could not delete. */
  failed?: SubscriptionRef[];
}

const SCOPE = /^([A-Za-z0-9_.-]+)(?:\/([A-Za-z0-9_.-]+))?$/;
const PULL_URL = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/;

/** `owner` or `owner/repo`; anything else (a URL, extra slashes, an empty part) is undefined. */
export function parsePruneScope(value: string): PruneScope | undefined {
  const match = SCOPE.exec(value);
  if (!match) return undefined;
  return { owner: match[1]!, ...(match[2] && { repo: match[2] }) };
}

const inScope = (ref: PrRef, scope: PruneScope | undefined): boolean =>
  scope === undefined ||
  (ref.owner.toLowerCase() === scope.owner.toLowerCase() &&
    (scope.repo === undefined || ref.repo.toLowerCase() === scope.repo.toLowerCase()));

/**
 * Delete every event subscription on a merged or closed pull request, whoever created it and
 * whatever its event types. Open PRs and PRs this account cannot read keep theirs.
 */
export async function runSubscriptionsPrune(
  scope: PruneScope | undefined,
  spawn: GhSpawn = spawnGh,
): Promise<PruneResult> {
  const listed = await listSubscriptions(spawn);
  if ("failure" in listed) {
    throw new ShepherdError(
      `gh event subscription list failed: ${listed.failure}`,
      EXIT.UNAVAILABLE,
    );
  }
  const rows = listed.rows.flatMap((row) => {
    const match = PULL_URL.exec(row.resourceUrl);
    const ref = match && { owner: match[1]!, repo: match[2]!, pr: Number(match[3]) };
    return ref && inScope(ref, scope) ? [{ id: row.id, ref }] : [];
  });
  const distinct = [...new Map(rows.map(({ ref }) => [prKey(ref), ref])).values()];
  const states = await readPrStates(distinct);
  const deleted: SubscriptionRef[] = [];
  const failed: SubscriptionRef[] = [];
  for (const { id, ref } of rows) {
    const state = states.get(prKey(ref));
    if (state !== "MERGED" && state !== "CLOSED") continue;
    const entry = { repo: `${ref.owner}/${ref.repo}`, pr: ref.pr, id };
    ((await deleteSubscription(spawn, id)) ? deleted : failed).push(entry);
  }
  return {
    deleted,
    kept: rows.length - deleted.length - failed.length,
    ...(failed.length > 0 && { failed }),
  };
}

export function formatPruneResult(result: PruneResult): string {
  const lines = result.deleted.map(({ repo, pr, id }) => `- deleted \`${id}\` (${repo}#${pr})`);
  for (const { repo, pr, id } of result.failed ?? []) {
    lines.push(`- could not delete \`${id}\` (${repo}#${pr})`);
  }
  const summary = `${result.deleted.length} deleted, ${result.kept} kept`;
  return lines.length > 0 ? `${lines.join("\n")}\n\n${summary}` : summary;
}
