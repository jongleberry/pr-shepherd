import type { RepoInfo } from "../github/client.mts";
import type { MergeMethod } from "../config/merge-method.mts";
import { GitHubRequestError } from "../github/errors.mts";
import { restQueueRequirement } from "../github/poll-summary-rest-queue.mts";
import { readRestBranchRules } from "../github/rest-rules-read.mts";
import { readRest, restObject, restRepoPath } from "../github/rest-reader-core.mts";
import { requestRestSyncMerge, type RestMergeOptions } from "../github/rest-merge.mts";
import { clearMergeRequestIf, recordFailedResponseIf } from "../state/merge-request-clear.mts";
import type { MergeRequestRecord } from "../state/merge-request.mts";
import {
  clearRepoMergeMethod,
  readRepoMergeMethod,
  writeRepoMergeMethod,
} from "../state/merge-method-cache.mts";
import type { PullState } from "./apply-merge-pull.mts";
import type { ApplyMergeResult } from "./apply-merge.mts";
import { withUnrecordedNote, type mergeResultFactory } from "./apply-merge-output.mts";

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
  try {
    const { baseRef, unavailable } = await readRestBranchRules(repo, pull.base.ref);
    return (
      restQueueRequirement({
        ...(baseRef && { baseRef }),
        transportUnavailable: unavailable,
      }) === false
    );
  } catch {
    return false;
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
    settings = restObject(await readRest<unknown>("GET", restRepoPath(repo)), "repository");
  } catch {
    return { kind: "unknown" };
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
function isMethodRefusal(error: unknown): boolean {
  return (
    error instanceof GitHubRequestError &&
    error.status === 405 &&
    /not allowed/i.test(error.message)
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
 * The method learned earlier for a `default` request, while REST still proves there is no queue
 * and the repository settings still allow only that method. Settings that now allow another or a
 * different method drop the cache. Undefined means the normal asynchronous route applies.
 */
export async function cachedDefaultMethod(
  repo: RepoInfo,
  pull: PullState,
  options: RestMergeOptions,
): Promise<MergeMethod | undefined> {
  if (options.mergeAction !== "default" || options.expectedStack) return undefined;
  const cacheKey = { owner: repo.owner, repo: repo.name };
  const cached = await readRepoMergeMethod(cacheKey);
  if (!cached) return undefined;
  const resolution = await resolveDefaultMergeMethod(repo, pull);
  if (resolution.kind === "method" && resolution.method === cached.method) return cached.method;
  if (resolution.kind !== "unknown") await clearRepoMergeMethod(cacheKey);
  return undefined;
}

/**
 * The synchronous SHA-guarded merge both routes share, under the request claim the caller holds.
 * Only a merged answer retires the claim (only while the path still holds `record`, never a
 * successor) and earns the success suffix. A 2xx that did not merge is a definite "not merged"
 * answer: the `cached-method` route (no UUID, no other request that could land) records it as a
 * failed response so a changed head or option can proceed; `sync-fallback` keeps its claim, since
 * its UUID'd asynchronous request may still merge the PR. A definite 4xx
 * refusal retires it; an unknown outcome (5xx, network) keeps it. A disabled method (405) also
 * drops the repository's cached method.
 */
export async function settleSyncMerge(ctx: {
  repo: RepoInfo;
  pr: number;
  key: { owner: string; repo: string; pr: number };
  record: MergeRequestRecord;
  method: MergeMethod;
  options: RestMergeOptions;
  factory: ReturnType<typeof mergeResultFactory>;
  suffix: string;
  route: NonNullable<ApplyMergeResult["merge_route"]>;
  /** Called on a definite 4xx refusal; a reason keeps the claim instead of retiring it. */
  keepOnRefusal?: (refusal: GitHubRequestError) => Promise<string | null>;
}): Promise<ApplyMergeResult> {
  const { repo, pr, key, record, method, options, factory, suffix, route, keepOnRefusal } = ctx;
  try {
    const response = await requestRestSyncMerge(repo, pr, {
      requireSha: options.requireSha,
      mergeMethod: method,
    });
    const merged = response.status === "merged";
    if (merged) await clearMergeRequestIf(key, record);
    // An unrecordable failure names the stuck state the next run meets.
    const unrecorded =
      !merged &&
      route === "cached-method" &&
      !(await recordFailedResponseIf(key, record, response.details));
    return {
      ...factory.project(
        merged
          ? {
              ...response,
              details: { ...response.details, message: `${response.details.message} ${suffix}` },
            }
          : unrecorded
            ? withUnrecordedNote(response, pr)
            : response,
      ),
      merge_route: route,
    };
  } catch (error) {
    const refused =
      error instanceof GitHubRequestError && error.status >= 400 && error.status < 500;
    const kept = refused ? ((await keepOnRefusal?.(error)) ?? null) : null;
    if (refused && kept === null) await clearMergeRequestIf(key, record);
    if (options.mergeAction === "default" && isMethodRefusal(error))
      await clearRepoMergeMethod({ owner: repo.owner, repo: repo.name });
    // Name why the record stayed, so a later "already sent" report is not a mystery; the status
    // and exit code stay GitHub's, so batches still stop.
    if (kept !== null && error instanceof GitHubRequestError)
      throw new GitHubRequestError(
        `${error.message} The merge request record, its UUID, and the sent fallback marker were kept because ${kept}`,
        {
          status: error.status,
          ...(error.rateLimit !== undefined && { rateLimit: error.rateLimit }),
          ...(error.retryAfterSeconds !== undefined && {
            retryAfterSeconds: error.retryAfterSeconds,
          }),
          ...(error.responseMessage !== undefined && { responseMessage: error.responseMessage }),
          ...(error.authSource !== undefined && { authSource: error.authSource }),
          exitCodeOverride: error.exitCode,
          cause: error,
        },
      );
    throw error;
  }
}
