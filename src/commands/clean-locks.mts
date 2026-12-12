import { randomUUID } from "node:crypto";
import { lstat, readdir, rename, rm, rmdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { resolvePrStatePath } from "../state/base.mts";
import { MERGE_REQUEST_LOCK_FILE, withMergeRequestLocks } from "../state/merge-request-lock.mts";

type Key = { owner: string; repo: string; pr: number };

interface Plan {
  /** PR state directories, each removed under its merge-request lock. */
  prs: Array<{ key: Key; path: string }>;
  /** Everything else found: files, links, stack and worktree directories. */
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
 * A symlink is removed as a link; what it points to is not this state.
 */
async function plan(base: string, target: string, into: Plan): Promise<Plan> {
  const segments = relative(base, target).split(sep).filter(Boolean);
  const key = prKey(segments);
  if ((await lstat(target)).isSymbolicLink()) into.others.push(target);
  else if (key) into.prs.push({ key, path: target });
  else if (segments.length >= 3) into.others.push(target);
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

interface Removal {
  /** Moved-aside copies to delete once the locks are released. */
  aside: string[];
  /** PR directories emptied in place, to remove once the locks are released if still empty. */
  emptied: string[];
}

/**
 * Renames a PR directory out of its state path in one step, so a merge request that starts once
 * the lock is released finds a fresh directory. When the rename is refused, empties it in place
 * instead, keeping the lock file so that no other process can take the lock before release.
 */
async function moveAside(path: string, into: Removal): Promise<void> {
  const aside = `${path}.removing-${randomUUID()}`;
  try {
    await rename(path, aside);
    into.aside.push(aside);
  } catch {
    const names = await readdir(path);
    for (const name of names.filter((n) => n !== MERGE_REQUEST_LOCK_FILE))
      await rm(join(path, name), { recursive: true, force: true });
    into.emptied.push(path);
  }
}

/**
 * Removes `target`. Unless `force` is set, it holds the merge-request lock of every PR found
 * under it while it moves that PR's state away, so no request is between its generation check and
 * its write; it throws, removing nothing, when any of those locks is busy. `force` removes without
 * the locks, the recovery for a lock that a crashed process left busy; the CLI allows it only for a
 * single PR.
 */
export async function removeUnderLocks(base: string, target: string, force = false): Promise<void> {
  const { prs, others, parents } = await plan(base, target, { prs: [], others: [], parents: [] });
  let removal: Removal = { aside: prs.map((p) => p.path), emptied: [] };
  if (!force) {
    // Two casings of one PR share one lock; taking it twice would find it busy.
    const keys = new Map(
      prs.map(({ key }) => [`${key.owner}/${key.repo}#${key.pr}`.toLowerCase(), key]),
    );
    const moved = await withMergeRequestLocks([...keys.values()], async () => {
      const into: Removal = { aside: [], emptied: [] };
      for (const { path } of prs) await moveAside(path, into);
      return into;
    });
    if (!moved.ok) {
      const { owner, repo, pr } = moved.busy;
      throw new Error(
        `the merge-request lock of ${owner}/${repo}#${pr} is busy, so nothing was removed. Rerun this command once that merge request settles. If a crashed process left that lock behind, run \`pr-shepherd admin clean pr ${pr} --force\` from a checkout of ${owner}/${repo}, which removes that PR's state without its lock, then rerun this command.`,
      );
    }
    removal = moved.value;
  }
  for (const path of [...removal.aside, ...others])
    await rm(path, { recursive: true, force: true });
  for (const path of [...removal.emptied, ...parents]) await rmdir(path).catch(() => {});
}

/**
 * A PR's merge request record, its status files and any successor claim (`merge-async*`), plus,
 * with `force`, the merge-request lock and any takeover claim a crashed process left behind.
 */
export const isMergeRequestFile = (name: string, force = false) =>
  name.startsWith("merge-async") || (force && name.startsWith(MERGE_REQUEST_LOCK_FILE));

/**
 * Removes only the merge request files of the PR directory `target`, under that PR's
 * merge-request lock unless `force` is set, and keeps everything else, such as the READY
 * receipt and seen markers (issue 955). Throws, removing nothing, when the lock is busy.
 */
export async function removeMergeRequestUnderLock(
  base: string,
  target: string,
  names: string[],
  force = false,
): Promise<void> {
  const key = prKey(relative(base, target).split(sep).filter(Boolean));
  if (!key) throw new Error(`not a PR state directory: ${target}`);
  const remove = async () => {
    for (const name of names) await rm(join(target, name), { force: true });
  };
  if (force) return remove();
  const done = await withMergeRequestLocks([key], remove);
  if (!done.ok)
    throw new Error(
      `the merge-request lock of ${key.owner}/${key.repo}#${key.pr} is busy, so nothing was removed. Rerun this command once that merge request settles. If a crashed process left that lock behind, add --force.`,
    );
}
