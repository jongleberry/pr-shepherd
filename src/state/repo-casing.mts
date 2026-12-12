/**
 * GitHub owner and repository names are case-insensitive, so state paths use them lowercased
 * (issue 969). State written before that sits under the casing of the PR reference it was written
 * for, such as `Acme/Widgets`. The first writing call for a repository in a process moves such
 * state to the lowercase path, so its seen markers, ready-delay and merge records carry over.
 */
import { existsSync, readdirSync, renameSync, rmdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { mkdirSyncGuarded as mkdirSync } from "./guarded-fs.mts";
import { isReadOnly } from "../execution-context.mts";

/** Lowercase paths this process has already checked. */
const checked = new Set<string>();

/**
 * Move each entry of a mixed-case folder for `owner/repo` (both already lowercase), such as a PR's
 * state folder, into the lowercase path when that path lacks it, newest folder first. An entry
 * the lowercase path already has stays where it is; `admin clean all` removes it. Emptied folders
 * are removed. Best effort: a race with another process or a failed move leaves that entry where
 * it was.
 */
export function adoptMixedCaseRepoDir(base: string, owner: string, repo: string): void {
  const target = join(base, owner, repo);
  if (isReadOnly() || checked.has(target)) return;
  checked.add(target);
  const variants = mixedCaseVariants(base, owner, repo);
  if (variants.length === 0) return;
  try {
    mkdirSync(target, { recursive: true });
  } catch {
    return;
  }
  for (const variant of variants) {
    for (const entry of namesIn(variant.repo)) {
      if (existsSync(join(target, entry))) continue;
      try {
        renameSync(join(variant.repo, entry), join(target, entry));
      } catch {
        // Another process moved it first, or the move failed; the entry stays.
      }
    }
    // Each fails while the folder still holds state.
    for (const folder of [variant.repo, variant.owner]) {
      try {
        rmdirSync(folder);
      } catch {
        break;
      }
    }
  }
}

/** The other casings of `owner/repo`, newest first. */
function mixedCaseVariants(
  base: string,
  owner: string,
  repo: string,
): { owner: string; repo: string }[] {
  const found: { owner: string; repo: string; modified: number }[] = [];
  for (const ownerName of namesIn(base).filter((name) => name.toLowerCase() === owner)) {
    const ownerDir = join(base, ownerName);
    for (const repoName of namesIn(ownerDir).filter((name) => name.toLowerCase() === repo)) {
      if (ownerName === owner && repoName === repo) continue;
      const path = join(ownerDir, repoName);
      const modified = statSync(path, { throwIfNoEntry: false })?.mtimeMs;
      if (modified !== undefined) found.push({ owner: ownerDir, repo: path, modified });
    }
  }
  return found.sort((a, b) => b.modified - a.modified);
}

function namesIn(directory: string): string[] {
  try {
    return readdirSync(directory);
  } catch {
    return [];
  }
}
