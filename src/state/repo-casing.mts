/**
 * GitHub owner and repository names are case-insensitive, so state paths use them lowercased
 * (issue 969). State written before that sits under the casing of the PR reference it was written
 * for, such as `Acme/Widgets`. `migrateStateCasing` moves such state to the lowercase paths, so its
 * seen markers, ready-delay and merge records carry over. The CLI and the library run it once per
 * process before any state access; resolving a state path never moves anything (issue 979).
 */
import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  renameSync,
  rmdirSync,
  statSync,
  type Stats,
} from "node:fs";
import { join } from "node:path";
import { mkdirSyncGuarded as mkdirSync } from "./guarded-fs.mts";
import { resolveStateBase } from "./base.mts";
import { isReadOnly } from "../execution-context.mts";

/** Lowercase paths this process has already checked. */
const checked = new Set<string>();
/** State bases this process has already migrated. */
const migrated = new Set<string>();

/**
 * Move every older casing under the state base into its lowercase path, once per process and base.
 * Entry points call it before their first state read, so nothing reads or writes the old casing.
 * A read-only scope moves nothing.
 */
export function migrateStateCasing(base = resolveStateBase()): void {
  if (isReadOnly() || migrated.has(base)) return;
  migrated.add(base);
  adoptAllMixedCaseRepoDirs(base);
}

/**
 * Move each entry of a mixed-case folder for `owner/repo` (both already lowercase), such as a PR's
 * state folder, into the lowercase path, newest folder first. An entry the lowercase path already
 * has is moved in as `<entry>.superseded-<id>`: nothing reads it, `admin clean repo` removes it,
 * and no later run can move it back over state that was cleaned. Emptied folders are removed.
 * Best effort: a race with another process or a failed move leaves that entry where it was.
 */
function adoptMixedCaseRepoDir(base: string, owner: string, repo: string): void {
  const target = join(base, owner, repo);
  if (isReadOnly() || checked.has(target)) return;
  checked.add(target);
  const variants = mixedCaseVariants(base, owner, repo);
  if (variants.length === 0) return;
  let lowercase: { dev: number; ino: number };
  try {
    mkdirSync(target, { recursive: true });
    lowercase = statSync(target);
  } catch {
    return;
  }
  for (const variant of variants) {
    // On a case-insensitive filesystem another casing names the lowercase folder itself.
    if (variant.dev === lowercase.dev && variant.ino === lowercase.ino) continue;
    for (const entry of namesIn(variant.repo)) {
      const name = existsSync(join(target, entry))
        ? `${entry}.superseded-${randomUUID().slice(0, 8)}`
        : entry;
      try {
        renameSync(join(variant.repo, entry), join(target, name));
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

/**
 * Run the move for every mixed-case repository folder under `base`. `admin clean` runs it before
 * it plans, so it plans what it removes after the folders settle.
 */
export function adoptAllMixedCaseRepoDirs(base: string): void {
  for (const [owner, repo] of mixedCaseRepos(base)) adoptMixedCaseRepoDir(base, owner, repo);
}

/** The older-casing repository folders the move would empty, for a dry run that moves nothing. */
export function listMixedCaseRepoDirs(base: string): string[] {
  return mixedCaseRepos(base).flatMap(([owner, repo]) => {
    const lowercase = inspect(join(base, owner, repo));
    return mixedCaseVariants(base, owner, repo)
      .filter((v) => !(lowercase && v.dev === lowercase.dev && v.ino === lowercase.ino))
      .map((v) => v.repo);
  });
}

/** Each lowercase `[owner, repo]` that has a mixed-case folder under `base`, once. */
function mixedCaseRepos(base: string): [string, string][] {
  const repos = new Map<string, [string, string]>();
  for (const owner of namesIn(base))
    for (const repo of namesIn(join(base, owner)))
      if (owner !== owner.toLowerCase() || repo !== repo.toLowerCase())
        repos.set(`${owner}/${repo}`.toLowerCase(), [owner.toLowerCase(), repo.toLowerCase()]);
  return [...repos.values()];
}

/**
 * The other casings of `owner/repo`, newest first. A symlinked owner or repository folder is not
 * state Shepherd wrote: `admin clean` removes it as a link, so its target is never moved.
 */
function mixedCaseVariants(
  base: string,
  owner: string,
  repo: string,
): { owner: string; repo: string; dev: number; ino: number }[] {
  const found: { owner: string; repo: string; dev: number; ino: number; modified: number }[] = [];
  for (const ownerName of namesIn(base).filter((name) => name.toLowerCase() === owner)) {
    const ownerDir = join(base, ownerName);
    if (!isRealDirectory(ownerDir)) continue;
    for (const repoName of namesIn(ownerDir).filter((name) => name.toLowerCase() === repo)) {
      if (ownerName === owner && repoName === repo) continue;
      const path = join(ownerDir, repoName);
      const stats = inspect(path);
      if (stats?.isDirectory())
        found.push({
          owner: ownerDir,
          repo: path,
          dev: stats.dev,
          ino: stats.ino,
          modified: stats.mtimeMs,
        });
    }
  }
  return found.sort((a, b) => b.modified - a.modified);
}

function isRealDirectory(path: string): boolean {
  return inspect(path)?.isDirectory() === true;
}

/** The folder itself, not a link's target; undefined when it cannot be read, which leaves it alone. */
function inspect(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}

function namesIn(directory: string): string[] {
  try {
    return readdirSync(directory);
  } catch {
    return [];
  }
}
