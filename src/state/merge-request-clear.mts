import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { link, rename, unlink } from "./guarded-fs.mts";
import {
  mergeRequestGeneration,
  mergeRequestPath,
  parseMergeRequest,
  type MergeRequestRecord,
} from "./merge-request.mts";

type Key = { owner: string; repo: string; pr: number };

/**
 * Retire a request only while the path still holds the record the caller read. The path is first
 * renamed away (atomic, so one process takes it), the moved copy is compared, and a mismatch is
 * restored with `link`, which never overwrites a newer claim. A newer claim that appears in the
 * window wins: the moved copy is dropped and the call reports "not cleared".
 */
export async function clearMergeRequestIf(
  key: Key,
  expected: MergeRequestRecord,
): Promise<boolean> {
  const taken = `${mergeRequestPath(key)}.supersede-${process.pid}-${randomUUID()}`;
  try {
    await rename(mergeRequestPath(key), taken);
  } catch {
    return false;
  }
  try {
    const moved = await readFile(taken, "utf8")
      .then((raw) => parseMergeRequest(raw))
      .catch(() => null);
    if (moved && mergeRequestGeneration(moved) === mergeRequestGeneration(expected)) return true;
    await link(taken, mergeRequestPath(key)).catch(() => {});
    return false;
  } finally {
    await unlink(taken).catch(() => {});
  }
}
