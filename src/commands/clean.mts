import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { resolveRepoStateDir, resolveStateBase } from "../state/base.mts";
import { adoptAllMixedCaseRepoDirs, listMixedCaseRepoDirs } from "../state/repo-casing.mts";
import {
  isMergeRequestFile,
  removeMergeRequestUnderLock,
  removeUnderLocks,
} from "./clean-locks.mts";
import {
  getRepoInfo,
  getCurrentPrNumber,
  getCurrentBranch,
  getPrNumberForBranch,
} from "../github/client.mts";

export type CleanVariant = "pr" | "stack" | "branch" | "current" | "repo" | "all";

interface CleanOptions {
  variant: CleanVariant;
  /** PR number string (for "pr") or branch name (for "branch"). Defaults to current. */
  value?: string;
  dryRun?: boolean;
  /** Remove without the merge-request locks: the recovery for a lock a crashed process left. */
  force?: boolean;
  /** Remove only the PR's merge request files (one PR only), keeping its READY receipt. */
  mergeRequest?: boolean;
}

export interface CleanResult {
  ok: boolean;
  variant: CleanVariant;
  dryRun: boolean;
  base: string;
  target: string;
  /** Paths removed (actual delete) or that would be removed (dry-run). */
  deleted: string[];
  /** Target path when it did not exist. */
  skipped: string[];
  /**
   * Dry run only: older-casing state folders a real run first moves into their lowercase paths,
   * which can change what it removes (issue 979). Omitted when there are none.
   */
  casingMoves?: string[];
  error?: string;
}

export async function runClean(opts: CleanOptions): Promise<CleanResult> {
  const dryRun = opts.dryRun ?? false;
  const rawBase = resolveStateBase();
  const base = await realpath(rawBase).catch(() => rawBase);
  // Settle older casings before planning, so the plan sees the folders where they end up. A dry
  // run moves nothing and lists them instead.
  const casingMoves = dryRun ? listMixedCaseRepoDirs(rawBase) : [];
  if (!dryRun) adoptAllMixedCaseRepoDirs(rawBase);

  let target: string;
  try {
    target = await resolveTarget(base, opts);
  } catch (e) {
    return {
      ok: false,
      variant: opts.variant,
      dryRun,
      base,
      target: "",
      deleted: [],
      skipped: [],
      error: e instanceof Error ? e.message : String(e),
    };
  }

  const done = (fields: Partial<CleanResult>): CleanResult => ({
    ok: true,
    variant: opts.variant,
    dryRun,
    base,
    target,
    deleted: [],
    skipped: [],
    ...(casingMoves.length > 0 && { casingMoves }),
    ...fields,
  });

  try {
    await stat(target);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT")
      return done({ ok: false, error: `Failed to stat target: ${(e as Error).message}` });
    return done({ skipped: [target] });
  }
  // A full clean removes a symlinked PR directory as a link; picking files out would follow it.
  if (opts.mergeRequest && (await lstat(target)).isSymbolicLink())
    return done({
      ok: false,
      error: `Refusing to follow a symlinked PR state directory: ${target}`,
    });

  let entries: string[];
  let names: string[] = [];
  try {
    names = await readdir(target);
    if (opts.mergeRequest) names = names.filter((name) => isMergeRequestFile(name, opts.force));
    entries = names.map((n) => join(target, n));
  } catch {
    entries = opts.mergeRequest ? [] : [target];
  }

  if (dryRun) return done({ deleted: entries });

  try {
    if (opts.mergeRequest) await removeMergeRequestUnderLock(base, target, names, opts.force);
    else await removeUnderLocks(base, target, opts.force);
  } catch (e) {
    return done({ ok: false, error: `Failed to remove target: ${(e as Error).message}` });
  }
  return done({ deleted: entries });
}

async function resolveTarget(base: string, opts: CleanOptions): Promise<string> {
  const { variant, value } = opts;

  if (variant === "all") {
    if (value !== undefined) {
      throw new Error(
        `"clean all" does not accept a positional argument; got "${value}". Did you mean "clean repo" or "clean pr"?`,
      );
    }
    return base;
  }

  const repo = await getRepoInfo();
  const { owner, name } = repo;
  // Same segment rules as every other state path. The directory itself stays under
  // `base`, which runClean has already realpath'd.
  resolveRepoStateDir({ owner, repo: name });
  const repoDir = join(base, owner.toLowerCase(), name.toLowerCase());

  if (variant === "repo") {
    if (value !== undefined) {
      throw new Error(
        `"clean repo" does not accept a positional argument; got "${value}". Did you mean "clean pr" or "clean branch"?`,
      );
    }
    return repoDir;
  }

  if (variant === "stack") {
    const n = value === undefined ? NaN : parseInt(value, 10);
    if (!Number.isFinite(n) || n <= 0 || String(n) !== value!.trim()) {
      throw new Error(`"clean stack" needs a native stack number; got ${value ?? "none"}`);
    }
    return join(repoDir, `stack-${n}`);
  }

  let prNumber: number;

  if (variant === "pr") {
    if (value !== undefined) {
      const n = parseInt(value, 10);
      if (!Number.isFinite(n) || n <= 0 || String(n) !== value.trim()) {
        throw new Error(`Invalid PR number: ${value}`);
      }
      prNumber = n;
    } else {
      const n = await getCurrentPrNumber();
      if (n === null) throw new Error("No open PR found for current branch");
      prNumber = n;
    }
  } else {
    // "branch" or "current"
    if (variant === "current" && value !== undefined) {
      throw new Error(
        `"clean current" does not accept a positional argument; got "${value}". Did you mean "clean branch"?`,
      );
    }
    const branchName = value ?? (await getCurrentBranch());
    if (branchName === "HEAD") {
      throw new Error("Could not resolve current branch (detached HEAD)");
    }
    const n = await getPrNumberForBranch(branchName, owner, name);
    if (n === null) throw new Error(`No open PR found for branch: ${branchName}`);
    prNumber = n;
  }

  return join(repoDir, String(prNumber));
}
