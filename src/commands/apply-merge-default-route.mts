import type { RepoInfo } from "../github/client.mts";
import type { MergeMethod } from "../config/merge-method.mts";
import { GitHubRequestError } from "../github/errors.mts";
import { restQueueRequirement } from "../github/poll-summary-rest-queue.mts";
import { readRestBranchRules } from "../github/rest-rules-read.mts";
import { readRest, restRepoPath } from "../github/rest-reader-core.mts";
import { requestRestSyncMerge, type RestMergeOptions } from "../github/rest-merge.mts";
import {
  clearRepoMergeMethod,
  readRepoMergeMethod,
  writeRepoMergeMethod,
} from "../state/merge-method-cache.mts";
import type { PullState } from "./apply-merge-pull.mts";
import type { ApplyMergeResult } from "./apply-merge.mts";
import type { mergeResultFactory } from "./apply-merge-output.mts";

export type DefaultMergeResolution =
  | { kind: "method"; method: MergeMethod }
  | { kind: "ambiguous"; allowed: MergeMethod[] }
  | { kind: "unknown" };

const METHODS: Array<[MergeMethod, string]> = [
  ["merge", "allow_merge_commit"],
  ["squash", "allow_squash_merge"],
  ["rebase", "allow_rebase_merge"],
];

/**
 * True only when REST proves the base branch has no merge queue: the same positive-rules-or-
 * complete-absence reading that routes `iterate` (`restQueueRequirement`). Classic branch
 * protection, hidden or paged rules, and any failed read all answer "not proven", because REST
 * exposes no queue flag of its own and `default` means "enqueue" on a queue repository.
 */
async function proveNoMergeQueue(repo: RepoInfo, pull: PullState): Promise<boolean> {
  const base = pull.base?.ref;
  if (!base) return false;
  try {
    const { baseRef, unavailable } = await readRestBranchRules(repo, base);
    return (
      restQueueRequirement({
        ...(baseRef && { baseRef }),
        transportUnavailable: unavailable,
      }) === false
    );
  } catch (error) {
    if (error instanceof GitHubRequestError) return false;
    throw error;
  }
}

/** The repository's single allowed merge method, when there is no queue and exactly one is on. */
export async function resolveDefaultMergeMethod(
  repo: RepoInfo,
  pull: PullState,
): Promise<DefaultMergeResolution> {
  if (!(await proveNoMergeQueue(repo, pull))) return { kind: "unknown" };
  let settings: Record<string, unknown>;
  try {
    settings = (await readRest<Record<string, unknown>>("GET", restRepoPath(repo))) ?? {};
  } catch (error) {
    if (error instanceof GitHubRequestError) return { kind: "unknown" };
    throw error;
  }
  const allowed = METHODS.filter(([, field]) => settings[field] === true).map(([method]) => method);
  if (allowed.length === 1) return { kind: "method", method: allowed[0]! };
  return allowed.length > 1 ? { kind: "ambiguous", allowed } : { kind: "unknown" };
}

/** The failure for an unreadable `default` status that could not be routed, naming the retry. */
export function unroutedDefaultMessage(status: number, resolution: DefaultMergeResolution): string {
  const retry =
    resolution.kind === "ambiguous"
      ? `retry with one of: ${resolution.allowed
          .map((method) => `--merge-action direct_merge --method ${method}`)
          .join(" ; ")}`
      : "if the repository has no merge queue, retry with --merge-action direct_merge --method <m> using a method it allows";
  return `The asynchronous merge status is unavailable (${status}). The PR is not merged; its request outcome is unknown and no duplicate was submitted. Shepherd did not choose a merge method for you: ${retry}.`;
}

/** GitHub names a disabled method in its 405, unlike the 405 of a pull that is not mergeable. */
export function isMethodRefusal(error: unknown): boolean {
  return (
    error instanceof GitHubRequestError &&
    error.status === 405 &&
    /not allowed/i.test(error.responseMessage ?? error.message)
  );
}

/** Persist the repository's method once the status-read fallback resolved it. */
export async function rememberRepoMergeMethod(
  repo: RepoInfo,
  method: MergeMethod,
  status: number,
): Promise<void> {
  await writeRepoMergeMethod(
    { owner: repo.owner, repo: repo.name },
    {
      method,
      reason: `merge-async-status-${status}`,
      recordedAt: Math.floor(Date.now() / 1000),
    },
  );
}

/**
 * A `default` request on a repository whose method was learned earlier: merge synchronously with
 * it instead of submitting merge-async, but only while REST still proves there is no queue.
 * Returns undefined when the normal asynchronous route applies.
 */
export async function cachedDefaultMerge(
  repo: RepoInfo,
  pr: number,
  pull: PullState,
  options: RestMergeOptions,
  factory: ReturnType<typeof mergeResultFactory>,
): Promise<ApplyMergeResult | undefined> {
  if (options.mergeAction !== "default" || options.expectedStack) return undefined;
  const key = { owner: repo.owner, repo: repo.name };
  const cached = await readRepoMergeMethod(key);
  if (!cached || !(await proveNoMergeQueue(repo, pull))) return undefined;
  try {
    const response = await requestRestSyncMerge(repo, pr, {
      requireSha: options.requireSha,
      mergeMethod: cached.method,
    });
    return {
      ...factory.project({
        ...response,
        details: {
          ...response.details,
          message:
            `${response.details.message ?? ""} (merged synchronously with the cached repository merge method)`.trim(),
        },
      }),
      merge_route: "cached-method",
    };
  } catch (error) {
    if (isMethodRefusal(error)) await clearRepoMergeMethod(key);
    throw error;
  }
}
