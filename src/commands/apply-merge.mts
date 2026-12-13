import { randomUUID } from "node:crypto";
import { mergeResultFactory, withUnboundHeads } from "./apply-merge-output.mts";
import {
  validateApplyMergeOptions,
  validateApplyMergeTarget,
  sameMergeOptions,
} from "./apply-merge-options.mts";
import { validateRestStackMergeReadiness } from "./rest-stack-merge-readiness.mts";
import { supersedeRefusal } from "./apply-merge-stack-membership.mts";
export { validateApplyMergeOptions } from "./apply-merge-options.mts";
import { EXIT, ShepherdError } from "../exit-codes.mts";
import { getCurrentPrNumber, getRepoInfo } from "../github/client.mts";
import { mergedResponse, readPull } from "./apply-merge-pull.mts";
import { cachedDefaultMethod, settleSyncMerge } from "./apply-merge-default-route.mts";
import { acknowledgedQueueRemoval } from "./apply-merge-supersede.mts";
import { claimMergeRequestLocked } from "../state/merge-request-claim.mts";
import { replaceableStaleRequest, staleRequestMessage } from "./apply-merge-stale.mts";
import { stackHeadDrift } from "./stack-lower-heads.mts";
import { resumeMergeRequest } from "./apply-merge-resume.mts";
import { withRestConditionalScope } from "../github/rest-conditional-scope.mts";
import { getGithubTransport } from "../github/transport.mts";
import { submitClaimedRequest } from "./apply-merge-submit.mts";
import { noUuidMessage } from "./apply-merge-sync-fallback.mts";
import { type RestMergeOptions, type RestMergeResponse } from "../github/rest-merge.mts";
import { readMergeRequest, type MergeRequestRecord } from "../state/merge-request.mts";

export interface ApplyMergeInput extends RestMergeOptions {
  prNumber?: number;
  targetRepository?: { owner: string; name: string };
}
export interface ApplyMergeResult extends RestMergeResponse {
  pr: number;
  repo: string;
  /** A mutation may already have reached GitHub. No new request will be issued. */
  uncertain?: true;
  note?: string;
  /** Present only when the merge left the asynchronous route: a synchronous fallback or cached method. */
  merge_route?: "sync-fallback" | "cached-method";
  /** A stack request's lower heads, checked before submission but not bound by GitHub (issue 951). */
  unbound_heads?: Array<{ pr: number; head_sha: string }>;
}
/** Submit one guarded asynchronous request, or resume its existing UUID without resubmitting. */
export async function runApplyMerge(input: ApplyMergeInput): Promise<ApplyMergeResult> {
  validateApplyMergeOptions(input);
  validateApplyMergeTarget(input, input.prNumber);
  if (getGithubTransport() !== "rest")
    throw new ShepherdError(
      "apply merge requires REST transport; pass --transport rest",
      EXIT.USAGE,
    );
  const repo = input.targetRepository ?? (await getRepoInfo());
  const pr = input.prNumber ?? (await getCurrentPrNumber());
  if (!pr)
    throw new ShepherdError(
      "No open PR found for current branch. Pass a PR explicitly.",
      EXIT.UNAVAILABLE,
    );
  validateApplyMergeTarget(input, pr);
  const key = { owner: repo.owner, repo: repo.name, pr };
  // The PR's own conditional scope: the pull and stack reads share the ETag cache the iterate tick
  // that printed this command just filled, so an unchanged resource answers a free 304 whose
  // stored body equals GitHub's current one. The merge-async GET and PUT stay unconditional.
  const result = await withRestConditionalScope(key, () => submitApplyMerge(input, repo, pr, key));
  return withUnboundHeads(result, key);
}

async function submitApplyMerge(
  input: ApplyMergeInput,
  repo: { owner: string; name: string },
  pr: number,
  key: { owner: string; repo: string; pr: number },
): Promise<ApplyMergeResult> {
  const options: RestMergeOptions = {
    requireSha: input.requireSha,
    mergeAction: input.mergeAction,
    ...(input.mergeMethod && { mergeMethod: input.mergeMethod }),
    ...(input.expectedStack && { expectedStack: input.expectedStack }),
  };
  const { failed, project } = mergeResultFactory(pr, repo, options);
  let existing = await readMergeRequest(key);
  const pull = await readPull(repo, pr);
  if (pull.merged === true) return project(mergedResponse(pull, "Pull request is merged."));
  if (pull.head?.sha !== input.requireSha)
    return failed("Current PR head does not match --require-sha; no merge request was submitted.");
  if (pull.state !== "open" || pull.draft !== false)
    return failed("Pull request must be open and ready for review.");
  const validate = () =>
    validateRestStackMergeReadiness(pr, repo, input.requireSha, input.expectedStack);
  const stale = await replaceableStaleRequest(repo, key, existing, options, validate);
  existing = stale.record;
  const { supersede, standaloneSupersede, stackValidated } = stale;
  const staleReason = stale.blockedReason;
  const removalAcknowledged = await acknowledgedQueueRemoval(key, existing, options);
  const replaceFailed =
    existing &&
    !existing.uncertain &&
    ((existing.response?.status === "failed" && !sameMergeOptions(existing.options, options)) ||
      (existing.response?.status === "enqueued" &&
        (removalAcknowledged || existing.options.requireSha !== options.requireSha)));
  if (existing && !replaceFailed && !supersede) {
    if (!sameMergeOptions(existing.options, options))
      return failed(
        staleReason
          ? staleRequestMessage(repo, pr, existing, staleReason)
          : "A persisted asynchronous merge request has different options; reconcile its outcome before requesting another merge.",
        true,
      );
    if (existing.response?.status !== undefined && existing.response.status !== "pending")
      return {
        ...project(existing.response),
        ...(existing.uncertain && { uncertain: true }),
        ...(existing.response.status === "enqueued" && {
          note: "This is the recorded request outcome; current merge-queue membership is not confirmed.",
        }),
      };
    if (!existing.uuid) return failed(noUuidMessage(pr, repo), true);
    return resumeMergeRequest({
      repo,
      pr,
      key,
      existing: { ...existing, uuid: existing.uuid },
      options,
      factory: { failed, project },
    });
  }
  let record: MergeRequestRecord = {
    version: 1,
    options,
    startedAtUnix: Math.floor(Date.now() / 1000),
    claimId: randomUUID(),
  };
  // A stacked PR cannot replace an unreadable request that has no stack baseline, so membership
  // alone decides, before any READY-receipt check could send the caller to `stack --merge`. A
  // replacement confirmed standalone needs no stack readiness reads; a stack replacement was
  // validated above.
  const blocked = standaloneSupersede ? await supersedeRefusal(pr, repo) : null;
  if (blocked) return failed(blocked, true);
  let validatedHeads = standaloneSupersede
    ? null
    : (stackValidated ?? { heads: await validate() }).heads;
  // Decided before the claim, but the synchronous merge only runs after it, so the durable
  // cross-process claim covers this route like every other.
  let cachedMethod =
    existing || validatedHeads ? undefined : await cachedDefaultMethod(repo, pull, options);
  // A PR can join a stack (`gh stack link`) while the cached method resolves, and GitHub refuses a
  // synchronous merge for a stacked PR. Readiness validation is the recheck: a stack it validates
  // (READY receipts included) goes async with that baseline; a PR it finds standalone keeps the
  // cached route, where GitHub's own refusal guards a later join.
  if (cachedMethod) {
    validatedHeads = await validate();
    if (validatedHeads) cachedMethod = undefined;
  }
  // The request binds only the top head, so re-read every layer right before submitting. This runs
  // before the claim: a refusal then leaves no durable record, and an unreadable re-read throws, so
  // the same command can be rerun and re-check instead of replaying a recorded failure.
  const drift = validatedHeads && (await stackHeadDrift(pr, repo, validatedHeads));
  if (drift) return failed(drift);
  if (validatedHeads) record = { ...record, stackHeads: validatedHeads };
  if (!(await claimMergeRequestLocked(key, existing, record, supersede, removalAcknowledged)))
    return failed(
      "Another merge request is already being submitted; resume this command after its outcome is recorded.",
      true,
    );
  // Recovery may have selected an older durable intent; retain its unique generation token.
  // Until this run records a response, no other run can replace or retire the claim (each needs a
  // response, a UUID, or an unreadable-status marker), so the writes below need no lock.
  record = (await readMergeRequest(key))!;
  // A recovered successor may carry an older or absent baseline; resumes must compare against the
  // heads this run just checked.
  if (validatedHeads) record = { ...record, stackHeads: validatedHeads };
  // A PR that joins a stack after the membership check above gets a definite refusal, which
  // retires this unsent claim; the next run validates it as a stack layer and submits async.
  if (cachedMethod)
    return settleSyncMerge({
      repo,
      pr,
      key,
      record,
      method: cachedMethod,
      options,
      factory: { failed, project },
      suffix: "(merged synchronously with the cached repository merge method)",
      route: "cached-method",
    });
  return submitClaimedRequest({ repo, pr, key, record, options, factory: { failed, project } });
}
