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

/**
 * True the first time this head change is claimed. A marker that cannot be saved answers false:
 * the notice stays in the header, and the poll never returns it again and again.
 */
export async function claimHeadChangeNotice(result: IterateResult): Promise<boolean> {
  const change = result.mergeQueue?.headChangedSinceRequest;
  if (!change) return false;
  const [owner, repo] = result.repo.split("/") as [string, string];
  const key = { owner, repo, pr: result.pr };
  const signature = `${change.currentHead}#${change.requestedAtUnix}`;
  if (await readSignatureMarker(key, FILE, signature)) return false;
  return (await writeSignatureMarker(key, FILE, signature)) === undefined;
}
