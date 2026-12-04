import { randomUUID } from "node:crypto";
import type { RepoInfo } from "../github/client.mts";
import { GitHubRequestError } from "../github/errors.mts";
import {
  getRestMerge,
  matchesRestMergeRequest,
  type RestMergeOptions,
} from "../github/rest-merge.mts";
import type { MergeRequestRecord } from "../state/merge-request.mts";
import { updateMergeRequestStatusLocked } from "../state/merge-request-claim.mts";
import { describeStackDrift, movedStackLayerHeads } from "./stack-lower-heads.mts";
import { mergedResponse, readPull } from "./apply-merge-pull.mts";
import {
  rememberRepoMergeMethod,
  resolveDefaultMergeMethod,
  unroutedDefaultMessage,
} from "./apply-merge-default-route.mts";
import type { mergeResultFactory } from "./apply-merge-output.mts";
import type { ApplyMergeResult } from "./apply-merge.mts";
import { syncFallback, syncSentMessage } from "./apply-merge-sync-fallback.mts";
import { stackedFailure, unreadableStatusMessage } from "./apply-merge-stack-membership.mts";

export interface ResumeContext {
  repo: RepoInfo;
  pr: number;
  key: { owner: string; repo: string; pr: number };
  existing: MergeRequestRecord & { uuid: string };
  options: RestMergeOptions;
  factory: ReturnType<typeof mergeResultFactory>;
}

/** Resume a recorded asynchronous request, falling back to the synchronous merge when unreadable. */
export async function resumeMergeRequest(ctx: ResumeContext): Promise<ApplyMergeResult> {
  const { repo, pr, key, existing, options, factory } = ctx;
  const { failed, project } = factory;
  try {
    const response = await getRestMerge(repo, pr, existing.uuid);
    if (
      response.status === "pending" &&
      (!matchesRestMergeRequest(response, options) || response.details.uuid !== existing.uuid)
    )
      return failed(
        "Asynchronous merge status does not match the persisted guarded request.",
        true,
      );
    // A readable status ends the unreadable episode: the `direct_merge` retry may no longer
    // supersede this request.
    const recorded = await updateMergeRequestStatusLocked(key, existing, (current) => {
      const { statusUnreadable: _readable, ...readable } = current;
      return { ...readable, response, statusRevision: randomUUID() };
    });
    // Only a write under the lock proves no unreadable marker remains; reporting pending while one
    // might would let the `direct_merge` retry supersede a request GitHub just reported.
    if (!recorded && response.status === "pending")
      return failed(
        "The asynchronous merge status is readable, but another `apply merge` run held the merge-request lock, so the readable status was not recorded. Rerun this command.",
        true,
      );
    // GitHub offers no way to cancel a pending request, and it binds only the top head, so a
    // lower layer pushed since validation can only be reported, not prevented.
    // The persisted baseline covers requests submitted without an `expectedStack`; the guard's
    // prefix covers records written before the baseline was kept.
    const baseline =
      existing.stackHeads ??
      options.expectedStack?.prefix.map((layer) => ({
        pr: layer.pr,
        headRefOid: layer.headRefOid,
      }));
    const drift =
      response.status === "pending" && baseline
        ? await movedStackLayerHeads(pr, repo, baseline).catch(() => undefined)
        : null;
    if (drift === undefined)
      return {
        ...project(response),
        uncertain: true,
        note: "Stack layer heads could not be re-read; a lower-layer push since validation cannot be ruled out. This pending request cannot be cancelled and may merge an unapproved commit. Rerun this command, check the PR on GitHub, and report this to the user.",
      };
    const drifted = drift && describeStackDrift(drift);
    if (drifted)
      return {
        ...project(response),
        uncertain: true,
        note: `${drifted}. This pending request cannot be cancelled and may merge the unapproved commit. Check the PR on GitHub and report this to the user.`,
      };
    return project(response);
  } catch (error) {
    // 404: the UUID expired. 403: the token cannot read merge-async status at all (for example a
    // GitHub App installation without that permission). Either way the status is unknown, so the
    // pull itself decides, and an unmerged direct merge converges through the synchronous route.
    if (!(error instanceof GitHubRequestError) || (error.status !== 404 && error.status !== 403))
      throw error;
    const latest = await readPull(repo, pr);
    if (latest.merged === true)
      return project(
        mergedResponse(latest, "Pull request is merged; its asynchronous status was unreadable."),
      );
    if (existing.syncMergeSent) return failed(syncSentMessage(pr), true);
    // The synchronous route guards the head SHA itself. A direct merge names its method; a
    // `default` request has none, so a repository without a merge queue and with exactly one
    // allowed method supplies it. Queue, method-less, and native-stack requests otherwise have no
    // synchronous equivalent, so their unknown outcome stays blocked.
    if (
      options.expectedStack ||
      existing.stackHeads ||
      options.mergeAction === "merge_queue" ||
      (options.mergeAction === "direct_merge" && !options.mergeMethod)
    )
      return failed(unreadableStatusMessage(error.status), true);
    // Older records may lack a stack baseline, and the PR may have joined a stack since submission;
    // `syncFallback` reads membership right before its claim.
    if (options.mergeAction === "direct_merge" && options.mergeMethod)
      return syncFallback(ctx, options.mergeMethod, error.status);
    // Read before resolution too, so a stacked PR never caches a repository method.
    const stacked = await stackedFailure(ctx, error.status);
    if (stacked) return stacked;
    const resolution = await resolveDefaultMergeMethod(repo, latest);
    if (resolution.kind === "method") {
      // Cached only once the final membership check confirms the PR is standalone.
      return syncFallback(ctx, resolution.method, error.status, () =>
        rememberRepoMergeMethod(repo, resolution.method, error.status),
      );
    }
    // The pending request may still execute, so the outcome stays uncertain. The marker lets the
    // `direct_merge` retry named in the message replace this request instead of being blocked by it.
    // A readable status another run recorded since this run read the request is newer than this
    // refusal, even when its response is unchanged, so it keeps the marker off.
    await updateMergeRequestStatusLocked(key, existing, (current) =>
      current.statusRevision === existing.statusRevision
        ? { ...current, statusUnreadable: true }
        : null,
    );
    return failed(unroutedDefaultMessage(error.status, resolution), true);
  }
}
