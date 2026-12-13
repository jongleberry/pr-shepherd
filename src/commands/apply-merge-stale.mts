import { randomUUID } from "node:crypto";
import type { RepoInfo } from "../github/client.mts";
import { GitHubRequestError } from "../github/errors.mts";
import { getRestMerge, type RestMergeOptions } from "../github/rest-merge.mts";
import { updateMergeRequestStatusLocked } from "../state/merge-request-claim.mts";
import { readMergeRequest, type MergeRequestRecord } from "../state/merge-request.mts";
import type { StackLayerHead } from "./stack-lower-heads.mts";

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

/** Why a request recorded `pending` for an older head is not known to be finished. */
export type StaleStatus = "pending" | "mismatch" | "unrecorded" | "unreadable";

/**
 * A request recorded `pending` for an older head than the one now requested. GitHub's own status
 * is the evidence it finished: only a terminal answer for that same UUID is recorded, after which
 * the ordinary replacement rules for a finished request apply (`staleStatus` absent). Otherwise
 * `staleStatus` says why it stays unknown: still pending, a status for another request or head,
 * a terminal answer the lock kept from being recorded, or an unreadable status (403, or 404 for
 * an expired UUID). Returns the record to use.
 */
export async function readStaleStatus(
  repo: RepoInfo,
  key: Key,
  existing: MergeRequestRecord | null,
  options: RestMergeOptions,
): Promise<{ record: MergeRequestRecord | null; staleStatus?: StaleStatus }> {
  if (
    !existing ||
    existing.uncertain ||
    !existing.uuid ||
    existing.response?.status !== "pending" ||
    existing.options.requireSha === options.requireSha
  )
    return { record: existing };
  return recordTerminalStatus(repo, key, { ...existing, uuid: existing.uuid });
}

/**
 * Read a recorded `pending` request's status by its UUID and record a terminal answer for that
 * same UUID and head. `staleStatus` says why nothing was recorded: still pending, a status for
 * another request or head, a terminal answer the lock kept from being recorded, or an unreadable
 * status (403, or 404 for an expired UUID). Other read failures throw.
 */
export async function recordTerminalStatus(
  repo: RepoInfo,
  key: Key,
  existing: MergeRequestRecord & { uuid: string },
): Promise<{ record: MergeRequestRecord | null; staleStatus?: StaleStatus }> {
  let response;
  try {
    response = await getRestMerge(repo, key.pr, existing.uuid);
  } catch (error) {
    if (error instanceof GitHubRequestError && (error.status === 403 || error.status === 404))
      return { record: existing, staleStatus: "unreadable" };
    throw error;
  }
  if (response.status === "pending") return { record: existing, staleStatus: "pending" };
  const { uuid, expected_head_sha: head } = response.details;
  if (
    (uuid !== undefined && uuid !== existing.uuid) ||
    (head !== undefined && head !== existing.options.requireSha)
  )
    return { record: existing, staleStatus: "mismatch" };
  const recorded = await updateMergeRequestStatusLocked(key, existing, (current) => {
    const { statusUnreadable: _readable, ...readable } = current;
    return { ...readable, response, statusRevision: randomUUID() };
  });
  if (!recorded) return { record: existing, staleStatus: "unrecorded" };
  return { record: await readMergeRequest(key) };
}

/**
 * Whether an unreadable stack request for an older head has nothing left it could merge. It is
 * SHA-guarded on a top head the PR no longer has, and a stack merge can otherwise only land lower
 * layers, so it is spent once every layer below this PR is merged, both in the stack `heads` that
 * validation just read and among the layers the old request recorded. A merged PR stays merged,
 * so no later change can make this answer wrong. A PR no longer in a stack (`heads` undefined),
 * or an old request that recorded no layers, proves nothing about what it could still merge.
 */
export function lowerLayersMerged(
  pr: number,
  heads: StackLayerHead[] | undefined,
  old: MergeRequestRecord,
): boolean {
  if (!heads?.some((head) => head.pr === pr)) return false;
  // A record with neither baseline may predate it, so the layers it could merge are unknown.
  if (!old.stackHeads && !old.options.expectedStack) return false;
  const merged = new Set(heads.filter((head) => head.merged).map((head) => head.pr));
  const lower = [
    ...heads.map((head) => head.pr),
    ...(old.stackHeads ?? []).map((head) => head.pr),
    ...(old.options.expectedStack?.prefix ?? []).map((member) => member.pr),
  ].filter((layer) => layer !== pr);
  return lower.every((layer) => merged.has(layer));
}
