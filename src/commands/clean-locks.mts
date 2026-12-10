import { randomUUID } from "node:crypto";
import { readdir, rename, rm } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { resolvePrStatePath } from "../state/base.mts";
import { withMergeRequestLocks } from "../state/merge-request-lock.mts";

const PR_DIR = /^[1-9]\d*$/;

/** Child directory names of `dir` that pass `keep`; none when it cannot be read. */
async function childDirs(dir: string, keep: (name: string) => boolean): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isDirectory() && keep(e.name)).map((e) => e.name);
}

/**
 * The PRs whose state lies under `target` (`<base>/<owner>/<repo>/<pr>`), so their merge-request
 * locks can be held while it is removed. A directory name no state path could produce is skipped.
 */
async function prKeysUnder(
  base: string,
  target: string,
): Promise<Array<{ owner: string; repo: string; pr: number }>> {
  const depth = relative(base, target).split(sep).filter(Boolean);
  const owners = depth.length >= 1 ? [depth[0]!] : await childDirs(base, () => true);
  const keys: Array<{ owner: string; repo: string; pr: number }> = [];
  for (const owner of owners) {
    const repos = depth.length >= 2 ? [depth[1]!] : await childDirs(join(base, owner), () => true);
    for (const repo of repos) {
      const prs =
        depth.length >= 3
          ? [depth[2]!].filter((n) => PR_DIR.test(n))
          : await childDirs(join(base, owner, repo), (n) => PR_DIR.test(n));
      for (const pr of prs) {
        const key = { owner, repo, pr: Number(pr) };
        try {
          resolvePrStatePath(key);
          keys.push(key);
        } catch {
          // Not a state directory pr-shepherd writes, so no merge request can lock it.
        }
      }
    }
  }
  return keys;
}

/**
 * Renames `target` out of every state path in one step and returns where it went, so a merge
 * request that starts once the locks are released finds a fresh directory and never loses files to
 * the recursive removal that follows. Removes in place only when the rename itself is refused (a
 * state base that is a mount point, say).
 */
async function moveAside(target: string): Promise<string> {
  const aside = `${target}.removing-${randomUUID()}`;
  try {
    await rename(target, aside);
    return aside;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return aside;
    await rm(target, { recursive: true, force: true });
    return target;
  }
}

/**
 * Removes `target` while holding the merge-request lock of every PR under it, so no request is
 * between its generation check and its write. Throws, removing nothing, when a live process holds
 * one of those locks.
 */
export async function removeUnderLocks(base: string, target: string): Promise<void> {
  const removed = await withMergeRequestLocks(await prKeysUnder(base, target), () =>
    moveAside(target),
  );
  if (!removed.ok) {
    const { owner, repo, pr } = removed.busy;
    throw new Error(
      `a live process holds the merge-request lock of ${owner}/${repo}#${pr}, so nothing was removed. Rerun this command after that merge request settles.`,
    );
  }
  await rm(removed.value, { recursive: true, force: true });
}
