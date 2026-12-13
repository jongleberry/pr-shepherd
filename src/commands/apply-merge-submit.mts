import type { RepoInfo } from "../github/client.mts";
import { GitHubRequestError } from "../github/errors.mts";
import {
  matchesRestMergeRequest,
  requestRestMerge,
  type RestMergeOptions,
  type RestMergeResponse,
} from "../github/rest-merge.mts";
import { randomUUID } from "node:crypto";
import { writeMergeRequest, type MergeRequestRecord } from "../state/merge-request.mts";
import type { mergeResultFactory } from "./apply-merge-output.mts";
import { staleRequestMessage } from "./apply-merge-stale.mts";
import type { ApplyMergeResult } from "./apply-merge.mts";

interface SubmitContext {
  repo: RepoInfo;
  pr: number;
  key: { owner: string; repo: string; pr: number };
  record: MergeRequestRecord;
  options: RestMergeOptions;
  factory: ReturnType<typeof mergeResultFactory>;
}

/** Send the claimed asynchronous request once and record its outcome. */
export async function submitClaimedRequest(ctx: SubmitContext): Promise<ApplyMergeResult> {
  const { repo, pr, key, record, options } = ctx;
  const { failed, project } = ctx.factory;
  let response: RestMergeResponse;
  const submittedAtUnix = Math.floor(Date.now() / 1000);
  try {
    response = await requestRestMerge(repo, pr, options);
  } catch (error) {
    if (error instanceof GitHubRequestError && error.status >= 400 && error.status < 500) {
      await writeMergeRequest(key, {
        ...record,
        response: {
          status: "failed",
          details: { message: error.responseMessage ?? error.message },
        },
      });
      throw error;
    }
    return failed(
      `Merge submission outcome is unknown: ${error instanceof Error ? error.message : String(error)}. No duplicate request will be submitted.`,
      true,
    );
  }
  const restored = restoreSupersededRequest(record, response, options);
  if (restored) {
    await writeMergeRequest(key, restored);
    return failed(staleRequestMessage(repo, pr, restored, "is still pending"), true);
  }
  if (response.status === "pending" && !matchesRestMergeRequest(response, options)) {
    const mismatch = failed(
      "GitHub returned a pending merge with different or unverifiable options; its UUID was not adopted.",
      true,
    );
    await writeMergeRequest(key, {
      ...record,
      response: { status: mismatch.status, details: mismatch.details },
      uncertain: true,
    });
    return mismatch;
  }
  await writeMergeRequest(key, {
    ...record,
    ...(response.details.uuid && response.status === "pending" && { uuid: response.details.uuid }),
    ...(response.status === "enqueued" && { submittedAtUnix }),
    response,
  });
  return {
    ...project(response),
    ...(record.supersededUuid && {
      note: `Superseded the unreadable request ${record.supersededUuid}; it may still execute, but only on the head SHA it was made for.`,
    }),
  };
}

/**
 * GitHub answered the replacement with the superseded request itself, still pending on its own
 * older head: it was live after all. Put it back on record, so later runs read its status again
 * instead of replaying an unknown outcome. Null for any other answer.
 */
function restoreSupersededRequest(
  record: MergeRequestRecord,
  response: RestMergeResponse,
  options: RestMergeOptions,
): MergeRequestRecord | null {
  const { uuid, expected_head_sha: head, merge_action: action } = response.details;
  if (
    response.status !== "pending" ||
    !record.supersededUuid ||
    uuid !== record.supersededUuid ||
    typeof head !== "string" ||
    !/^[0-9a-f]{40}$/.test(head) ||
    head === options.requireSha ||
    !action
  )
    return null;
  const oldOptions: RestMergeOptions = {
    requireSha: head,
    mergeAction: action,
    ...(response.details.merge_method && { mergeMethod: response.details.merge_method }),
  };
  if (!matchesRestMergeRequest(response, oldOptions)) return null;
  return {
    version: 1,
    options: oldOptions,
    startedAtUnix: record.startedAtUnix,
    claimId: randomUUID(),
    uuid,
    response,
    // A stack replacement validated every layer the old request recorded, so its baseline, with
    // the top layer back on the old head, lets a later run still tell when nothing is left for it.
    ...(record.stackHeads && {
      stackHeads: record.stackHeads.map((layer, index, all) =>
        index === all.length - 1 ? { pr: layer.pr, headRefOid: head } : layer,
      ),
    }),
  };
}
