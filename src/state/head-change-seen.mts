/**
 * One returned notice for a head that moved after its merge was requested.
 *
 * `$PR_SHEPHERD_STATE_DIR/<owner>/<repo>/<pr>/head-change-seen.json`
 * `--until-terminal` returns its `WAIT` or `READY` once for each head and request, then keeps
 * polling. The request time stays the same when GitHub turns auto-merge into a queue entry.
 */

import type { IterateResult } from "../types.mts";
import { readSignatureMarker, writeSignatureMarker } from "./signature-marker.mts";

const FILE = "head-change-seen.json";

function notice(result: IterateResult) {
  const change = result.mergeQueue?.headChangedSinceRequest;
  if (!change) return null;
  const [owner, repo] = result.repo.split("/") as [string, string];
  return {
    key: { owner, repo, pr: result.pr },
    signature: `${change.currentHead}#${change.requestedAtUnix}`,
  };
}

/** Whether the result carries a head change that no poll has returned yet. */
export async function hasHeadChangeNotice(result: IterateResult): Promise<boolean> {
  const pending = notice(result);
  return pending !== null && !(await readSignatureMarker(pending.key, FILE, pending.signature));
}

/**
 * True when this call recorded the notice, so the poll may return it. A marker that cannot be
 * saved answers false: the change stays in the header, and the poll never returns it repeatedly.
 */
export async function claimHeadChangeNotice(result: IterateResult): Promise<boolean> {
  const pending = notice(result);
  if (pending === null || !(await hasHeadChangeNotice(result))) return false;
  return (await writeSignatureMarker(pending.key, FILE, pending.signature)) === undefined;
}
