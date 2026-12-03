import type { RepoInfo } from "../github/client.mts";
import { EXIT, ShepherdError } from "../exit-codes.mts";
import { readRestStackMembership, readRestStackTopology } from "../github/rest-stack-read.mts";

/** A stack layer and the head commit the caller validated for it. */
export interface StackLayerHead {
  pr: number;
  headRefOid: string;
}

/**
 * GitHub's `merge-async` request binds only the requested (top) PR's head SHA. Re-read the stack
 * and return the layers whose head is no longer the validated one, so a push to a lower layer
 * after validation is caught before submission and on each `pending` resume. A layer GitHub no
 * longer lists is not reported: a request that is already merging lower layers removes them.
 */
export async function movedStackLayerHeads(
  pr: number,
  repo: RepoInfo,
  expected: readonly StackLayerHead[],
): Promise<number[]> {
  // A request that is already merging lower layers can leave the stack entirely: nothing to compare.
  if (!(await readRestStackMembership(pr, repo))) return [];
  const topology = await readRestStackTopology(pr, repo);
  const current = new Map(topology.ordered.map((member) => [member.number, member.headRefOid]));
  return expected
    .filter((layer) => current.has(layer.pr) && current.get(layer.pr) !== layer.headRefOid)
    .map((layer) => layer.pr);
}

/**
 * The refusal message when a validated layer head moved; undefined when unchanged. A re-read that
 * fails throws, so nothing is recorded and the same command can be rerun.
 */
export async function stackHeadDrift(
  pr: number,
  repo: RepoInfo,
  heads: readonly StackLayerHead[],
): Promise<string | undefined> {
  let moved: number[];
  try {
    moved = await movedStackLayerHeads(pr, repo, heads);
  } catch (error) {
    throw new ShepherdError(
      `Stack layer heads could not be re-read (${error instanceof Error ? error.message : String(error)}); no merge request was submitted. Rerun this command.`,
      EXIT.UNAVAILABLE,
    );
  }
  if (moved.length === 0) return undefined;
  return `${movedLayersMessage(moved)}; no merge request was submitted. Rerun \`pr-shepherd stack <PR> --merge\`.`;
}

export const movedLayersMessage = (moved: readonly number[]) =>
  `Stack layer${moved.length === 1 ? "" : "s"} ${moved.map((n) => `#${n}`).join(", ")} changed head after validation`;
