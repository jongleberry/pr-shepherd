import type { RepoInfo } from "../github/client.mts";
import type { RestMergeOptions, RestMergeResponse } from "../github/rest-merge.mts";
import type { ApplyMergeResult } from "./apply-merge.mts";

export function mergeResultFactory(pr: number, repo: RepoInfo, options: RestMergeOptions) {
  const failed = (message: string, uncertain?: true): ApplyMergeResult => ({
    pr,
    repo: `${repo.owner}/${repo.name}`,
    status: "failed",
    details: {
      message,
      expected_head_sha: options.requireSha,
      merge_action: options.mergeAction,
      ...(options.mergeMethod && { merge_method: options.mergeMethod }),
    },
    ...(uncertain && { uncertain }),
  });
  const project = (response: RestMergeResponse): ApplyMergeResult => ({
    pr,
    repo: `${repo.owner}/${repo.name}`,
    ...response,
  });
  return { failed, project };
}

/** A failed answer the lock kept from being recorded, naming the stuck state the next run meets. */
export const withUnrecordedNote = (response: RestMergeResponse, pr: number): RestMergeResponse => ({
  ...response,
  details: {
    ...response.details,
    message: `${response.details.message} This failure could not be recorded (the merge request lock was busy or the record changed). If the original request record is still there, a rerun reports an unknown outcome with no UUID, and its message names \`pr-shepherd admin clean pr ${pr} --merge-request\`; if another request replaced or removed it, a rerun follows that record instead.`,
  },
});
