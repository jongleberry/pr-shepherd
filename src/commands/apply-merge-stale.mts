import { randomUUID } from "node:crypto";
import type { RepoInfo } from "../github/client.mts";
import { GitHubRequestError } from "../github/errors.mts";
import { getRestMerge, type RestMergeOptions } from "../github/rest-merge.mts";
import { updateMergeRequestStatusLocked } from "../state/merge-request-claim.mts";
import { readMergeRequest, type MergeRequestRecord } from "../state/merge-request.mts";

type Key = { owner: string; repo: string; pr: number };

/** The refusal for an older request whose outcome is still unknown; each rerun reads its status again. */
export function staleRequestMessage(
  repo: RepoInfo,
  pr: number,
  old: MergeRequestRecord,
  reason: string,
): string {
  return `The earlier asynchronous merge request (UUID ${old.uuid}, head ${old.options.requireSha}) ${reason}. No new request was submitted. A PR that still reads open does not mean the earlier request failed: it may still merge the PR. Rerun this same command later, because each run reads that request's status from GitHub again; if it stays pending or unreadable, report the unconfirmed outcome to the user. Run \`pr-shepherd admin clean pr ${pr} --merge-request\` from a checkout of ${repo.owner}/${repo.name} (it cleans the current checkout's repository) only after a person has confirmed on GitHub that the earlier request cannot still merge the PR, never because the PR merely reads open; it removes only the request record, keeping the READY receipt, so a new one can be submitted.`;
}

/**
 * A request recorded `pending` for an older head than the one now requested. GitHub's own status
 * is the evidence it finished: only a terminal answer for that same UUID is recorded, after which
 * the ordinary replacement rules for a finished request apply. A still-pending or mismatching
 * status records nothing, so the request stays blocking. Returns the record to use.
 *
 * An unreadable status (403, or 404 for an expired UUID) on a request with no stack baseline or
 * stack guard returns `supersede`: the request is SHA-guarded on its own head, which the PR no
 * longer has, so it cannot merge this head. The caller still confirms the PR is standalone before
 * it replaces the record, because `merge-async` on a stack can merge lower layers whatever the top
 * head is, and an older record may predate its stack baseline.
 */
export async function refreshStalePending(
  repo: RepoInfo,
  key: Key,
  existing: MergeRequestRecord | null,
  options: RestMergeOptions,
): Promise<{ record: MergeRequestRecord | null; blockedReason?: string; supersede?: true }> {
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
      return existing.stackHeads || existing.options.expectedStack || options.expectedStack
        ? { record: existing, blockedReason: "has an unreadable status" }
        : { record: existing, supersede: true };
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
