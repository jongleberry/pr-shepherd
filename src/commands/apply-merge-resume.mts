import { randomUUID } from "node:crypto";
import type { RepoInfo } from "../github/client.mts";
import { GitHubRequestError } from "../github/errors.mts";
import { readRestStackMembership } from "../github/rest-stack-read.mts";
import {
  getRestMerge,
  matchesRestMergeRequest,
  type RestMergeOptions,
} from "../github/rest-merge.mts";
import {
  mergeRequestGeneration,
  readMergeRequest,
  writeMergeRequestStatus,
  type MergeRequestRecord,
} from "../state/merge-request.mts";
import { withMergeRequestLock } from "../state/merge-request-lock.mts";
import { updateMergeRequestStatusLocked } from "../state/merge-request-claim.mts";
import { describeStackDrift, movedStackLayerHeads } from "./stack-lower-heads.mts";
import { mergedResponse, readPull } from "./apply-merge-pull.mts";
import {
  settleSyncMerge,
  rememberRepoMergeMethod,
  resolveDefaultMergeMethod,
  unroutedDefaultMessage,
} from "./apply-merge-default-route.mts";
import type { mergeResultFactory } from "./apply-merge-output.mts";
import type { ApplyMergeResult } from "./apply-merge.mts";

interface ResumeContext {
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
    // Older records may lack a stack baseline, and the PR may have joined a stack since submission.
    const membership = await readRestStackMembership(pr, repo).catch(() => undefined);
    if (membership === undefined)
      return failed(
        `${unreadableStatusMessage(error.status)} Shepherd could not verify native-stack membership. Check REST stack-read access and retry the same command.`,
        true,
      );
    if (membership) return failed(unreadableStatusMessage(error.status), true);
    if (options.mergeAction === "direct_merge" && options.mergeMethod)
      return syncFallback(ctx, options.mergeMethod);
    const resolution = await resolveDefaultMergeMethod(repo, latest);
    if (resolution.kind === "method") {
      await rememberRepoMergeMethod(repo, resolution.method, error.status);
      return syncFallback(ctx, resolution.method);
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

const unreadableStatusMessage = (status: number) =>
  `The asynchronous merge status is unavailable (${status}). The PR is not merged; its request outcome is unknown and no duplicate was submitted.`;

const syncSentMessage = (pr: number) =>
  `The synchronous merge fallback was already sent for this request and its outcome is unconfirmed. The PR is not merged yet, and no duplicate was submitted. A PR that still reads open does not mean the request failed: the earlier request may still merge it. Rerun Shepherd later and report the unconfirmed outcome to the user. Run \`pr-shepherd admin clean pr ${pr}\` only after a person has confirmed on GitHub that neither the earlier merge-async request nor the synchronous merge can still land (for example, the head changed or the PR closed), never because the PR merely reads open; it removes the request record so a new one can be submitted.`;

/**
 * Sends the synchronous fallback at most once per request: under the merge-request lock the record
 * must still be the one read, without a sent marker, and the marker is written before the PUT.
 * A concurrent resumer, or a repeat after an unconfirmed answer, then reports `uncertain`.
 */
async function syncFallback(
  ctx: ResumeContext,
  method: NonNullable<RestMergeOptions["mergeMethod"]>,
): Promise<ApplyMergeResult> {
  const { repo, pr, key, existing, options, factory } = ctx;
  const owned = await withMergeRequestLock(
    key,
    async () => {
      const current = await readMergeRequest(key);
      if (!current || mergeRequestGeneration(current) !== mergeRequestGeneration(existing))
        return "changed";
      if (current.syncMergeSent) return "sent";
      // A readable status recorded since this run's refused read is newer than that refusal.
      if (current.statusRevision !== existing.statusRevision) return "readable";
      // The sent fallback owns this request now, so the unreadable marker no longer invites a
      // `direct_merge` retry to supersede it.
      const { statusUnreadable: _routed, ...sending } = current;
      await writeMergeRequestStatus(key, { ...sending, syncMergeSent: true });
      return "owned";
    },
    () => "changed" as const,
  );
  if (owned === "sent") return factory.failed(syncSentMessage(pr), true);
  if (owned === "readable")
    return factory.failed(
      "Another `apply merge` run read this request's status after this run's status read was refused, so no synchronous fallback was sent. Rerun this command to resume the request.",
      true,
    );
  if (owned === "changed")
    return factory.failed(
      "Another merge request is already being submitted; resume this command after its outcome is recorded.",
      true,
    );
  return settleSyncMerge({
    repo,
    pr,
    key,
    record: existing,
    method,
    options,
    factory,
    suffix: "(merged synchronously: the asynchronous status was unreadable)",
    route: "sync-fallback",
  });
}
