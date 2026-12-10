import { randomUUID } from "node:crypto";
import { lstat, readdir, rename, rm, rmdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { resolvePrStatePath } from "../state/base.mts";
import { withMergeRequestLocks } from "../state/merge-request-locks.mts";

type Key = { owner: string; repo: string; pr: number };

interface Plan {
  /** PR state directories, each removed under its merge-request lock. */
  prs: Array<{ key: Key; path: string }>;
  /** Everything else found: files, stack and worktree directories. */
  others: string[];
  /** Owner, repository and base directories, deepest first, removed only once empty. */
  parents: string[];
}

const PR_DIR = /^[1-9]\d*$/;

/** The PR key a directory `<base>/<owner>/<repo>/<pr>` stands for, or null when it is none. */
function prKey(segments: string[]): Key | null {
  const [owner, repo, pr] = segments;
  if (segments.length !== 3 || !PR_DIR.test(pr!)) return null;
  const key = { owner: owner!, repo: repo!, pr: Number(pr) };
  try {
    resolvePrStatePath(key);
    return key;
  } catch {
    return null;
  }
}

/**
 * Lists what `target` holds, as found now. A PR directory created later is not listed, so it is
 * left alone: removing a parent only once it is empty never takes state that arrived meanwhile.
 */
async function plan(base: string, target: string, into: Plan): Promise<Plan> {
  const segments = relative(base, target).split(sep).filter(Boolean);
  const key = prKey(segments);
  if (key) into.prs.push({ key, path: target });
  // A symlink is removed as a link: its target's contents are not this state.
  else if (segments.length >= 3 || (await lstat(target)).isSymbolicLink()) into.others.push(target);
  else {
    const entries = await readdir(target, { withFileTypes: true });
    for (const entry of entries) {
      const path = join(target, entry.name);
      if (entry.isDirectory()) await plan(base, path, into);
      else into.others.push(path);
    }
    into.parents.push(target);
  }
  return into;
}

/**
 * Renames a PR directory out of its state path in one step and returns where it went, so a merge
 * request that starts once the lock is released finds a fresh directory. When the rename is
 * refused, the directory is removed in place, still under the lock, and nothing is returned.
 */
async function moveAside(path: string): Promise<string | null> {
  const aside = `${path}.removing-${randomUUID()}`;
  try {
    await rename(path, aside);
    return aside;
  } catch {
    await rm(path, { recursive: true, force: true });
    return null;
  }
}

/**
 * Removes `target` while holding the merge-request lock of every PR found under it, so no request
 * is between its generation check and its write. Throws, removing nothing, when a lock stays busy.
 */
export async function removeUnderLocks(base: string, target: string): Promise<void> {
  const { prs, others, parents } = await plan(base, target, { prs: [], others: [], parents: [] });
  const moved = await withMergeRequestLocks(
    prs.map((p) => p.key),
    async () => {
      const aside: string[] = [];
      for (const { path } of prs) {
        const to = await moveAside(path);
        if (to) aside.push(to);
      }
      return aside;
    },
  );
  if (!moved.ok) {
    const { owner, repo, pr } = moved.busy;
    throw new Error(
      `a live process holds the merge-request lock of ${owner}/${repo}#${pr}, so nothing was removed. Rerun this command after that merge request settles.`,
    );
  }
  for (const path of [...moved.value, ...others]) await rm(path, { recursive: true, force: true });
  for (const path of parents) await rmdir(path).catch(() => {});
}
