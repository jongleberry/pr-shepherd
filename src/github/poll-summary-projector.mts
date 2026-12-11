import { pollCommandFields } from "./poll-summary-command.mts";
import { loadConfig } from "../config/load.mts";
import { updateReadyDelay } from "../commands/ready-delay.mts";
import { formatPrUrl } from "../pr-reference.mts";
import { loadSeenMap } from "../state/seen-comments.mts";
import * as receipts from "../state/ready-receipts.mts";
import type {
  MergeStateStatus,
  PollSummaryCommandOptions,
  PollSummaryItem,
  ReviewDecision,
} from "../types.mts";
import type { RepoInfo } from "./client.mts";
import type { RawSummaryPr } from "./poll-summary-raw.mts";
import { summarizePollSummaryChecks } from "./poll-summary-checks.mts";
import { evaluatePollSummaryReview } from "./poll-summary-review.mts";
import { currentQueueRemovalEvent, projectQueueRemoval } from "./poll-summary-queue-removal.mts";
import { applyUnseenCheckAnnotations } from "./poll-summary-annotations.mts";
import { isCurrentSummaryReady } from "./poll-summary-readiness.mts";
import { applyOpenCheckBlockers } from "./poll-summary-check-blockers.mts";
import * as route from "./poll-summary-route.mts";
import * as probe from "./poll-summary-annotation-probe.mts";
import {
  applyPendingWorkflowSuites,
  applyUnreportedRequiredChecks,
  summaryRequiredContexts,
} from "./poll-summary-unreported.mts";
import { aliasThreadSeenMarkers } from "./rest-identities.mts";
import {
  graphqlStackQueueRequirement,
  restQueueRequirement,
  stackLinearHistoryRequirement,
} from "./poll-summary-rest-queue.mts";
import { detectBlockingReviewer } from "./poll-summary-blocking-reviewer.mts";
export async function summarizePollSummaryPr(
  raw: RawSummaryPr,
  repo: RepoInfo,
  opts: PollSummaryCommandOptions,
  viewerCanAdminister: boolean | undefined = undefined,
  mergeTargetContexts?: readonly string[],
  /** Aggregate polls only: apply rule-driven auto-resolve. Receipt and merge validation reads never mutate. */
  applyRuleAutoResolve = false,
): Promise<PollSummaryItem> {
  const repoName = `${repo.owner}/${repo.name}`;
  const seen = await loadSeenMap({ owner: repo.owner, repo: repo.name, pr: raw.number });
  await aliasThreadSeenMarkers(
    repo,
    raw.number,
    raw.reviewThreads.nodes.map(({ id }) => id),
    seen,
  );
  const required = summaryRequiredContexts(raw, mergeTargetContexts);
  const checks = summarizePollSummaryChecks(raw, required);
  applyUnreportedRequiredChecks(raw, checks, required);
  applyPendingWorkflowSuites(raw, checks);
  const { review, ruleAutoResolve } = await evaluatePollSummaryReview(
    raw,
    seen,
    viewerCanAdminister,
    applyRuleAutoResolve && route.normalizePollSummaryState(raw.state) === "OPEN"
      ? { owner: repo.owner, repo: repo.name, pr: raw.number }
      : undefined,
  );
  const blockingReviewerInProgress = detectBlockingReviewer(raw);
  const removalEvent = currentQueueRemovalEvent(raw);
  const autoMergeRequest = route.summaryAutoMergeRequest(raw);
  let { action, reasons } = route.routePollSummary(raw, checks, review, opts);
  let remainingSeconds: number | undefined;
  if (
    raw.isDraft &&
    blockingReviewerInProgress &&
    (action === "mark_ready" ||
      reasons.includes("draft-auto-mark-ready-disabled") ||
      reasons.includes("draft-readiness-verification-required"))
  ) {
    action = "wait";
    reasons = ["blocking-reviewer-in-progress"];
  }
  ({ action, reasons } = await applyUnseenCheckAnnotations(
    raw,
    repo,
    { action, reasons },
    checks,
    seen,
    required,
  ));
  const appearsReady = reasons.includes("appears-ready");
  if (opts.stackPrNumber === undefined) {
    const readyDelaySeconds =
      opts.readyDelaySeconds ?? loadConfig().iterate["ready-delay-minutes"] * 60;
    const readyState = await updateReadyDelay(
      raw.number,
      appearsReady,
      readyDelaySeconds,
      repo.owner,
      repo.name,
      { headSha: raw.headRefOid, summary: true },
    );
    if (appearsReady && !readyState.shouldCancel) {
      action = "wait";
      reasons = ["ready-delay"];
      remainingSeconds = readyState.remainingSeconds;
    }
  }
  const stack = raw.stack
    ? {
        number: raw.stack.number,
        size: raw.stack.size,
        position: raw.stackEntry?.position ?? 0,
        baseRefName: raw.stack.baseRefName,
      }
    : undefined;
  const receipt =
    opts.stackPrNumber === undefined
      ? null
      : await receipts.readReadyReceipt({ owner: repo.owner, repo: repo.name, pr: raw.number });
  // Queued layers skip BLOCKED, so they get no exception; others cost no extra probe.
  const olderThreadsSettled =
    !raw.isInMergeQueue && receipts.receiptResolvedAllThreads(receipt, raw);
  if (opts.stackPrNumber !== undefined)
    await probe.hydrateReadyAnnotationProbe(raw, repo, review, olderThreadsSettled);
  // A queued PR's base can advance. Keep the receipt base while the probe is complete.
  const receiptFingerprint =
    opts.stackPrNumber === undefined
      ? null
      : probe.readyFingerprint(
          raw.isInMergeQueue && receipt ? { ...raw, baseRefOid: receipt.baseRefOid } : raw,
          receipt?.readinessFingerprint ?? null,
        );
  const currentReady = isCurrentSummaryReady(raw, checks, review, {
    allowQueuedProgress: opts.stackPrNumber !== undefined && raw.isInMergeQueue,
    olderThreadsSettled: olderThreadsSettled && !probe.annotationProbeUnavailable(raw),
  });
  const readyReceipt =
    receiptFingerprint !== null &&
    receipts.isReadyReceiptCurrent(receipt, {
      headRefOid: raw.headRefOid,
      baseRefOid: raw.isInMergeQueue && receipt ? receipt.baseRefOid : raw.baseRefOid,
      readinessFingerprint: receiptFingerprint,
      status: currentReady ? "READY" : "PENDING",
      isDraft: raw.isDraft,
    });
  const queueRemoval =
    removalEvent?.id && readyReceipt && receipt?.acknowledgedQueueRemovalId === removalEvent.id
      ? undefined
      : removalEvent
        ? projectQueueRemoval(removalEvent)
        : undefined;
  const blocked = await applyOpenCheckBlockers(
    raw,
    repo,
    { action, reasons },
    checks,
    review,
    opts.stackPrNumber !== undefined,
    required,
  );
  action = blocked.action;
  reasons = blocked.reasons;
  const requiresMergeQueue =
    raw.transport === "rest" ? restQueueRequirement(raw) : graphqlStackQueueRequirement(raw);
  const requiresLinearHistory = stackLinearHistoryRequirement(raw);
  return {
    pr: raw.number,
    repo: repoName,
    ...(raw.transport && { transport: raw.transport }),
    ...(raw.transportUnavailable?.length && { transportUnavailable: raw.transportUnavailable }),
    title: raw.title,
    url: raw.url || formatPrUrl(repoName, raw.number),
    ...(raw.author?.login && { authorLogin: raw.author.login }),
    action,
    reasons,
    state: route.normalizePollSummaryState(raw.state),
    mergeable: raw.mergeable as PollSummaryItem["mergeable"],
    mergeStateStatus: raw.mergeStateStatus as MergeStateStatus,
    ...(raw.reviewDecision && { reviewDecision: raw.reviewDecision as ReviewDecision }),
    headRefName: raw.headRefName,
    headRefOid: raw.headRefOid,
    baseRefName: raw.baseRefName,
    ...(raw.isDraft && { isDraft: true as const }),
    ...(raw.isInMergeQueue && { isInMergeQueue: true as const }),
    ...(requiresMergeQueue !== undefined && { requiresMergeQueue }),
    ...(requiresLinearHistory && { requiresLinearHistory }),
    ...(queueRemoval && { queueRemoval }),
    ...(autoMergeRequest && { autoMergeRequest }),
    ...(blockingReviewerInProgress && { blockingReviewerInProgress: true as const }),
    ...(remainingSeconds !== undefined && { remainingSeconds }),
    ...(Object.keys(checks).length > 0 && { checks }),
    ...(Object.keys(review).length > 0 && { review }),
    ...(ruleAutoResolve && { ruleAutoResolve }),
    ...(stack && { stack }),
    ...(readyReceipt && { readyReceipt: true as const }),
    ...((opts.stackPrNumber !== undefined && raw.state === "OPEN") ||
    (!["wait", "cancel"].includes(action) &&
      !(opts.stackPrNumber !== undefined && raw.stack && action === "merge"))
      ? pollCommandFields(repoName, raw.number, raw.isDraft, opts)
      : {}),
    ...(blocked.pollProbe ? { pollProbe: true as const } : {}),
  };
}
