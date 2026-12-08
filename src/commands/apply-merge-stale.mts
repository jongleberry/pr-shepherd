import { randomUUID } from "node:crypto";
import { buildPrShepherdCommand } from "../cli/runner.mts";
import type { RepoInfo } from "../github/client.mts";
import { GitHubRequestError } from "../github/errors.mts";
import { getRestMerge, type RestMergeOptions } from "../github/rest-merge.mts";
import { formatPrUrl } from "../pr-reference.mts";
import { updateMergeRequestStatusLocked } from "../state/merge-request-claim.mts";
import { readMergeRequest, type MergeRequestRecord } from "../state/merge-request.mts";

type Key = { owner: string; repo: string; pr: number };

/** The command that reads the old request's status again: its own options, so it resumes by UUID. */
function reconcileCommand(repo: RepoInfo, pr: number, old: RestMergeOptions): string {
  return buildPrShepherdCommand([
    "apply",
    "merge",
    formatPrUrl(`${repo.owner}/${repo.name}`, pr),
    "--require-sha",
    old.requireSha,
    "--merge-action",
    old.mergeAction,
    ...(old.mergeMethod ? ["--method", old.mergeMethod] : []),
    ...(old.expectedStack ? ["--expected-stack", JSON.stringify(old.expectedStack)] : []),
    "--transport",
    "rest",
  ]).text;
}

/** Names the one command that settles a stale request, for the refusal a still-unknown outcome gets. */
export function staleRequestMessage(
  repo: RepoInfo,
  pr: number,
  old: RestMergeOptions,
  reason: string,
): string {
  return `A persisted asynchronous merge request for head ${old.requireSha} ${reason}; its outcome must be reconciled before requesting another merge. Run \`${reconcileCommand(repo, pr, old)}\` to read its status; once GitHub reports it finished, rerun this command.`;
}

/**
 * A request recorded `pending` for an older head than the one now requested. GitHub's own status
 * is the evidence it finished: only a terminal answer for that same UUID is recorded, after which
 * the ordinary replacement rules for a finished request apply. A still-pending, unreadable, or
 * mismatching status records nothing, so the request stays blocking. Returns the record to use.
 */
export async function refreshStalePending(
  repo: RepoInfo,
  key: Key,
  existing: MergeRequestRecord | null,
  options: RestMergeOptions,
): Promise<{ record: MergeRequestRecord | null; blockedReason?: string }> {
  if (
    !existing ||
    existing.uncertain ||
    !existing.uuid ||
    existing.response?.status !== "pending" ||
    existing.options.requireSha === options.requireSha
  )
    return { record: existing };
  let response;
  try {
    response = await getRestMerge(repo, key.pr, existing.uuid);
  } catch (error) {
    if (error instanceof GitHubRequestError && (error.status === 403 || error.status === 404))
      return { record: existing, blockedReason: "has an unreadable status" };
    throw error;
  }
  if (response.status === "pending") return { record: existing, blockedReason: "is still pending" };
  const { uuid, expected_head_sha: head } = response.details;
  if (
    (uuid !== undefined && uuid !== existing.uuid) ||
    (head !== undefined && head !== existing.options.requireSha)
  )
    return { record: existing, blockedReason: "has a status that does not match it" };
  const recorded = await updateMergeRequestStatusLocked(key, existing, (current) => {
    const { statusUnreadable: _readable, ...readable } = current;
    return { ...readable, response, statusRevision: randomUUID() };
  });
  if (!recorded) return { record: existing, blockedReason: "could not be recorded as finished" };
  return { record: await readMergeRequest(key) };
}
