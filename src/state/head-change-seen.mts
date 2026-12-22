/**
 * One presented triage tick for a head that moved after its merge was requested.
 *
 * `$PR_SHEPHERD_STATE_DIR/<owner>/<repo>/<pr>/head-change-seen.json`
 * The caller may keep the request, so the same head and request then wait like any other. The
 * request time stays the same when GitHub turns auto-merge into a queue entry.
 */

import { readSignatureMarker, writeSignatureMarker, type StateKey } from "./signature-marker.mts";

const FILE = "head-change-seen.json";

/** A new head or a newer request is a new situation. */
export function headChangeSignature(headSha: string, requestedAtUnix: number): string {
  return `${headSha}#${requestedAtUnix}`;
}

export function readHeadChangeSeen(key: StateKey, signature: string): Promise<boolean> {
  return readSignatureMarker(key, FILE, signature);
}

/** The save error, if any. */
export function writeHeadChangeSeen(key: StateKey, signature: string): Promise<string | undefined> {
  return writeSignatureMarker(key, FILE, signature);
}
