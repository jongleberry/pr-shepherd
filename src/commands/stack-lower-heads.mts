import type { RepoInfo } from "../github/client.mts";
import { EXIT, ShepherdError } from "../exit-codes.mts";
import { readRestStackMembership, readRestStackTopology } from "../github/rest-stack-read.mts";

/** A stack layer and the head commit the caller validated for it. */
export interface StackLayerHead {
  pr: number;
  headRefOid: string;
  /** A predecessor GitHub still lists that has already merged. */
  merged?: true;
}

/** How the stack's layers below the merged PR differ from the validated set. */
export interface StackDrift {
  /** Validated layers whose head is no longer the validated one. */
  moved: number[];
  /** Layers now below the merged PR that were never validated. */
  added: number[];
  /** Validated layers GitHub no longer lists (only reported when `strict`). */
  missing: number[];
}

/**
 * GitHub's `merge-async` request binds only the requested (top) PR's head SHA. Re-read the stack
 * and report layers below it that moved or were added since validation, so a push or a new layer
 * is caught before submission and on each `pending` resume. After submission, a layer GitHub no
 * longer lists is tolerated, because a request that is already merging lower layers removes them;
 * before submission (`strict`) a vanished layer or stack is drift too.
 */
export async function movedStackLayerHeads(
  pr: number,
  repo: RepoInfo,
  expected: readonly StackLayerHead[],
  options: { strict?: boolean } = {},
): Promise<StackDrift> {
  const known = new Set(expected.map((layer) => layer.pr));
  if (!(await readRestStackMembership(pr, repo)))
    return { moved: [], added: [], missing: options.strict ? [...known] : [] };
  const topology = await readRestStackTopology(pr, repo);
  const current = new Map(topology.ordered.map((member) => [member.number, member.headRefOid]));
  const below = topology.ordered
    .slice(
      0,
      Math.max(
        0,
        topology.ordered.findIndex((member) => member.number === pr),
      ),
    )
    .map((member) => member.number);
  return {
    moved: expected
      .filter((layer) => current.has(layer.pr) && current.get(layer.pr) !== layer.headRefOid)
      .map((layer) => layer.pr),
    added: below.filter((number) => !known.has(number)),
    missing: options.strict ? [...known].filter((number) => !current.has(number)) : [],
  };
}

const list = (prs: readonly number[]) => prs.map((n) => `#${n}`).join(", ");

/** One sentence naming each kind of drift, or undefined when there is none. */
export function describeStackDrift(drift: StackDrift): string | undefined {
  const parts = [
    drift.moved.length > 0 && `Stack layers ${list(drift.moved)} changed head after validation`,
    drift.added.length > 0 && `Stack layers ${list(drift.added)} were added after validation`,
    drift.missing.length > 0 &&
      `Stack layers ${list(drift.missing)} left the stack after validation`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join("; ") : undefined;
}

/**
 * The refusal message when the stack drifted since validation; undefined when unchanged. A
 * re-read that fails throws, so nothing is recorded and the same command can be rerun.
 */
export async function stackHeadDrift(
  pr: number,
  repo: RepoInfo,
  heads: readonly StackLayerHead[],
): Promise<string | undefined> {
  let drift: StackDrift;
  try {
    drift = await movedStackLayerHeads(pr, repo, heads, { strict: true });
  } catch (error) {
    throw new ShepherdError(
      `Stack layer heads could not be re-read (${error instanceof Error ? error.message : String(error)}); no merge request was submitted. Rerun this command.`,
      EXIT.UNAVAILABLE,
      { cause: error },
    );
  }
  const message = describeStackDrift(drift);
  return (
    message &&
    `${message}; no merge request was submitted. Rerun \`pr-shepherd stack <PR> --merge\`.`
  );
}
