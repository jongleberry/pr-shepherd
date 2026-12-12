import { randomUUID } from "node:crypto";
import type { RepoInfo } from "../github/client.mts";
import { GitHubRequestError } from "../github/errors.mts";
import { EXIT, ShepherdError } from "../exit-codes.mts";
import { getRestMerge, type RestMergeOptions } from "../github/rest-merge.mts";
import { updateMergeRequestStatusLocked } from "../state/merge-request-claim.mts";
import { readMergeRequest, type MergeRequestRecord } from "../state/merge-request.mts";
import type { StackLayerHead } from "./stack-lower-heads.mts";
import { supersedesUnreadableDefault } from "./apply-merge-supersede.mts";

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
 * head is, and an older record may predate its stack baseline. On a stack request, or a new
 * request with a stack guard, it stays blocked but returns `stackRequest`: the caller may still
 * replace it once validation shows every lower layer merged (`lowerLayersMerged`).
 */
async function refreshStalePending(
  repo: RepoInfo,
  key: Key,
  existing: MergeRequestRecord | null,
  options: RestMergeOptions,
): Promise<{
  record: MergeRequestRecord | null;
  blockedReason?: string;
  supersede?: true;
  stackRequest?: true;
}> {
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
        ? { record: existing, blockedReason: "has an unreadable status", stackRequest: true }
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

/**
 * Whether an unreadable stack request for an older head has nothing left it could merge. It is
 * SHA-guarded on a top head the PR no longer has, and a stack merge can otherwise only land lower
 * layers, so it is spent once every layer below this PR is merged, both in the stack `heads` that
 * validation just read and among the layers the old request recorded. A merged PR stays merged,
 * so no later change can make this answer wrong. A PR no longer in a stack (`heads` undefined),
 * or an old request that recorded no layers, proves nothing about what it could still merge.
 */
function lowerLayersMerged(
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

/**
 * Whether the recorded request may be replaced without reconciling it. A standalone replacement
 * (`standaloneSupersede`) is confirmed by a membership read the caller still makes; an unreadable
 * stack request for an older head is replaced only after `validate` reads the stack and every
 * layer below the PR is merged, and those validated heads come back in `stackValidated`.
 */
export async function replaceableStaleRequest(
  repo: RepoInfo,
  key: Key,
  existing: MergeRequestRecord | null,
  options: RestMergeOptions,
  validate: () => Promise<StackLayerHead[] | undefined>,
): Promise<{
  record: MergeRequestRecord | null;
  blockedReason?: string;
  supersede: boolean;
  standaloneSupersede: boolean;
  stackValidated?: { heads: StackLayerHead[] | undefined };
}> {
  if (supersedesUnreadableDefault(existing, options))
    return { record: existing, supersede: true, standaloneSupersede: true };
  const refreshed = await refreshStalePending(repo, key, existing, options);
  const { record, blockedReason } = refreshed;
  const standalone = refreshed.supersede === true;
  if (!refreshed.stackRequest || !record)
    return {
      record,
      ...(blockedReason && { blockedReason }),
      supersede: standalone,
      standaloneSupersede: standalone,
    };
  // A stack that fails validation cannot be shown spent; keep the stale refusal, whose rerun
  // advice still holds, rather than trading it for a validation refusal. A GitHub read failure
  // (access, rate limit, outage) still throws, keeping its own exit code.
  let stackValidated: { heads: StackLayerHead[] | undefined };
  try {
    stackValidated = { heads: await validate() };
  } catch (error) {
    if (!isValidationRefusal(error)) throw error;
    return {
      record,
      ...(blockedReason && { blockedReason }),
      supersede: false,
      standaloneSupersede: false,
    };
  }
  return lowerLayersMerged(key.pr, stackValidated.heads, record)
    ? { record, supersede: true, standaloneSupersede: false, stackValidated }
    : {
        record,
        ...(blockedReason && { blockedReason }),
        supersede: false,
        standaloneSupersede: false,
        stackValidated,
      };
}

/** The refusal `validateRestStackMergeReadiness` raises for a stack that is not ready. */
function isValidationRefusal(error: unknown): boolean {
  return (
    error instanceof ShepherdError &&
    !(error instanceof GitHubRequestError) &&
    error.exitCode === EXIT.UNAVAILABLE
  );
}
