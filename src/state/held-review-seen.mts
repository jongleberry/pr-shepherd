/**
 * Review items a returned result already named as held while the PR is in the merge queue.
 *
 * `$PR_SHEPHERD_STATE_DIR/<owner>/<repo>/<pr>/held-review-seen.json`
 * This is separate from the seen markers: a held item's body was not shown, so the item still
 * appears in full if the PR leaves the queue without merging.
 */

import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { resolvePrStatePath } from "./base.mts";
import { mkdir, writeFile } from "./guarded-fs.mts";
import type { StateKey } from "./signature-marker.mts";

const FILE = "held-review-seen.json";

/** The recorded IDs. Empty when the file is missing or malformed. */
export async function readHeldReviewIds(key: StateKey): Promise<Set<string>> {
  try {
    const parsed = JSON.parse(await readFile(resolvePrStatePath(key, FILE), "utf8")) as {
      ids?: unknown;
    } | null;
    return new Set(Array.isArray(parsed?.ids) ? (parsed.ids as string[]) : []);
  } catch {
    return new Set();
  }
}

/** Adds the IDs to the recorded ones. False when the file could not be saved. */
export async function addHeldReviewIds(key: StateKey, ids: string[]): Promise<boolean> {
  try {
    const path = resolvePrStatePath(key, FILE);
    const all = [...(await readHeldReviewIds(key)), ...ids];
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify({ ids: [...new Set(all)] }));
    return true;
  } catch {
    return false;
  }
}
