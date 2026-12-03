import type { RepoInfo } from "../github/client.mts";
import { GitHubRequestError } from "../github/errors.mts";
import {
  matchesRestMergeRequest,
  requestRestMerge,
  type RestMergeOptions,
  type RestMergeResponse,
} from "../github/rest-merge.mts";
import { writeMergeRequest, type MergeRequestRecord } from "../state/merge-request.mts";
import type { mergeResultFactory } from "./apply-merge-output.mts";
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
      note: `Superseded the unreadable default request ${record.supersededUuid}; it may still execute, and both requests are guarded by the same head SHA.`,
    }),
  };
}
