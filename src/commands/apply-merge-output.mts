import type { RepoInfo } from "../github/client.mts";
import type { RestMergeOptions, RestMergeResponse } from "../github/rest-merge.mts";
import { readMergeRequest } from "../state/merge-request.mts";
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

/**
 * Adds the lower-layer heads a submitted stack request was checked against. GitHub binds the
 * request only to this PR's head, so a push to one of these before the merge lands is not
 * prevented (issue 951). The submission already stands, so an unreadable record only omits them.
 */
export async function withUnboundHeads(
  result: ApplyMergeResult,
  key: { owner: string; repo: string; pr: number },
): Promise<ApplyMergeResult> {
  if (result.status !== "pending" && result.status !== "enqueued") return result;
  const record = await readMergeRequest(key).catch(() => null);
  const unbound = record?.stackHeads?.filter((head) => head.pr !== result.pr && !head.merged) ?? [];
  if (unbound.length === 0) return result;
  return {
    ...result,
    unbound_heads: unbound.map(({ pr, headRefOid }) => ({ pr, head_sha: headRefOid })),
  };
}
