/**
 * GitHub owner and repository names are case-insensitive, so state paths use them lowercased
 * (issue 969). State written before that sits under the casing of the PR reference it was written
 * for, such as `Acme/Widgets`. The first writing call for a repository in a process moves such a
 * folder to the lowercase path, so its seen markers, ready-delay and merge records carry over.
 */
import { existsSync, readdirSync, renameSync, rmdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { mkdirSyncGuarded as mkdirSync } from "./guarded-fs.mts";
import { isReadOnly } from "../execution-context.mts";

/** Lowercase paths this process has already checked. */
const checked = new Set<string>();

/**
 * Move the newest mixed-case folder for `owner/repo` (both already lowercase) to the lowercase
 * path, when that path does not exist yet. Other mixed-case folders for the same repository stay
 * where they are; `admin clean all` removes them. Best effort: a race with another process or a
 * failed move leaves the state where it was.
 */
export function adoptMixedCaseRepoDir(base: string, owner: string, repo: string): void {
  const target = join(base, owner, repo);
  if (isReadOnly() || checked.has(target)) return;
  checked.add(target);
  if (existsSync(target)) return;
  const source = newestVariant(base, owner, repo);
  if (source === undefined) return;
  try {
    mkdirSync(join(base, owner), { recursive: true });
    renameSync(join(source.owner, source.repo), target);
  } catch {
    return;
  }
  if (source.owner !== join(base, owner)) {
    try {
      rmdirSync(source.owner);
    } catch {
      // It still holds another repository's state.
    }
  }
}

function newestVariant(
  base: string,
  owner: string,
  repo: string,
): { owner: string; repo: string } | undefined {
  let newest: { owner: string; repo: string; modified: number } | undefined;
  for (const ownerName of namesMatching(base, owner)) {
    const ownerDir = join(base, ownerName);
    for (const repoName of namesMatching(ownerDir, repo)) {
      if (ownerName === owner && repoName === repo) continue;
      const modified = statSync(join(ownerDir, repoName), { throwIfNoEntry: false })?.mtimeMs;
      if (modified !== undefined && (newest === undefined || modified > newest.modified))
        newest = { owner: ownerDir, repo: repoName, modified };
    }
  }
  return newest;
}

function namesMatching(directory: string, lowercase: string): string[] {
  try {
    return readdirSync(directory).filter((name) => name.toLowerCase() === lowercase);
  } catch {
    return [];
  }
}
