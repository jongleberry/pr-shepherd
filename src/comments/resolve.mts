/* eslint-disable max-lines */
import { graphqlWithRateLimit, type RepoInfo } from "../github/client.mts";
import type { ResolveOptions } from "../types.mts";
import { addPrShepherdMarker } from "./marker.mts";
import { findExistingReplies } from "./existing-reply-scan.mts";
import {
  isRateLimitMessage,
  rateLimitFromError,
  rateLimitFromGraphQlResult,
  type ResolveRateLimitStop,
} from "./rate-limit.mts";
import { setPendingOps, type ResolveMutationOp } from "./pending-ops.mts";
import { publishShepherdPendingReviews, type PendingReviewOutcome } from "./pending-reviews.mts";
import { waitForSha } from "./sha-poll.mts";
import { githubOperation, getGithubTransport } from "../github/transport.mts";
import { resolveGraphqlThreadId } from "../github/rest-identities.mts";
import { applyRestReviewChunk, isAmbiguousMutationError } from "./rest-review-mutations.mts";
import {
  assertReplyOutcomeKnown,
  rememberUncertainReplies,
  trackAdoptedReplyThreads,
} from "./uncertain-replies.mts";
import { isRestSessionRefusal } from "../github/rest-session-refusal.mts";
import { EXIT, ShepherdError } from "../exit-codes.mts";
import { readReplyRecoveryEvidence, type ReplyEvidence } from "../github/reply-recovery-read.mts";
import {
  GitHubRequestError,
  isRetryableGraphQlInternal,
  type GitHubGraphQlError,
} from "../github/errors.mts";

export interface ResolveResult {
  repliedThreads: string[];
  resolvedThreads: string[];
  minimizedComments: string[];
  dismissedReviews: string[];
  errors: string[];
  rateLimit?: ResolveRateLimitStop;
  sessionRefusal?: string;
  instructions?: string[];
  /** IDs GitHub denied (403/404); Shepherd omits them from later commands until edited. */
  deniedIds?: string[];
  /** This login's pending reviews holding only pr-shepherd replies, submitted so they are visible. */
  publishedPendingReviews?: string[];
  unrepliedThreads?: string[];
  unresolvedThreads?: string[];
  unminimizedComments?: string[];
  undismissedReviews?: string[];
}

const COMMENTED_DISMISS_ERROR_PATTERNS = [
  /can\s*not\s+dismiss[\s\S]*?commented pull request review/i,
];

type GraphQlErrorLike = GitHubGraphQlError;

function dedupeIds(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function isCommentedDismissError(message: string): boolean {
  return COMMENTED_DISMISS_ERROR_PATTERNS.some((pattern) => pattern.test(message));
}

function dismissReviewNonDismissibleMessage(id: string): string {
  return `Not dismissed: ${id} is a COMMENTED review. Use --minimize-comment-ids instead; --dismiss-review-ids is only for CHANGES_REQUESTED reviews.`;
}

function mutationErrorMessage(errors: GraphQlErrorLike[], alias: string): string | undefined {
  const messages = errors
    .filter((error) => Array.isArray(error.path) && error.path.includes(alias))
    .map((error) => error.message);
  return messages.length > 0 ? messages.join("; ") : undefined;
}

function uncertainReplyIds(
  ids: string[],
  confirmed: string[],
  errors: GraphQlErrorLike[],
): string[] {
  return ids.filter((id, index) => {
    if (confirmed.includes(id)) return false;
    const applicable = errors.filter(
      (error) =>
        error.path === undefined || (Array.isArray(error.path) && error.path[0] === `p${index}`),
    );
    return applicable.length === 0 || isRetryableGraphQlInternal(applicable);
  });
}

export async function applyResolveOptions(
  pr: number,
  repo: RepoInfo,
  opts: ResolveOptions,
  preflight?: {
    headSha?: string;
    pendingReviews?: number;
    evidence: Map<string, ReplyEvidence>;
  },
): Promise<ResolveResult> {
  const resolveThreadIds = dedupeIds(opts.resolveThreadIds ?? []);
  const replyThreadIds = dedupeIds(opts.replyThreadIds ?? []);
  const minimizeCommentIds = opts.minimizeCommentIds ?? [];
  const dismissReviewIds = dedupeIds(opts.dismissReviewIds ?? []);

  const result: ResolveResult = {
    repliedThreads: [],
    resolvedThreads: [],
    minimizedComments: [],
    dismissedReviews: [],
    errors: [],
  };

  if ((dismissReviewIds.length > 0 || replyThreadIds.length > 0) && !opts.dismissMessage) {
    throw new Error("--message is required when replying to threads or dismissing reviews");
  }

  // A preflight that already saw the required head stands in for the first poll; its
  // recovery evidence is used only when no poll wait separated it from the mutation.
  const headConfirmed = !opts.requireSha || preflight?.headSha === opts.requireSha;
  const preloadedEvidence = headConfirmed ? preflight?.evidence : undefined;
  if (opts.requireSha && !headConfirmed) {
    // Verify GitHub received the commit before resolving — prevents auto-merge
    // before reviewers see the fix.
    await waitForSha(pr, repo, opts.requireSha);
  }

  const known = await assertReplyOutcomeKnown(
    { repo, pr },
    replyThreadIds,
    opts.dismissMessage ?? "",
  );
  const adopted = [
    ...known,
    ...(opts.adoptExistingReplies
      ? await findExistingReplies(
          { repo, pr },
          replyThreadIds.filter((id) => !known.includes(id)),
          opts.dismissMessage ?? "",
          preloadedEvidence,
        )
      : []),
  ];
  result.repliedThreads.push(...adopted);
  trackAdoptedReplyThreads(result, adopted);

  const replyIds = replyThreadIds.filter((id) => !adopted.includes(id));
  // A reply that names no review joins this login's pending review when one exists, unseen by
  // anyone else (issue 943). The preflight counts them; without one, bulkApply flags any reply
  // GitHub did not report as submitted, and an adopted reply may be a pending one.
  // A counted review stays a reason to check after a head wait, but a count of 0 is only current
  // when no wait separated the preflight from these writes.
  const pendingCount = headConfirmed ? preflight?.pendingReviews : undefined;
  const pendingSteps: string[] = [];
  const stopped =
    replyIds.length > 0 && preflight?.pendingReviews
      ? await publishBeforeReplying(repo, pr, result, pendingSteps)
      : false;
  // A count of 0 proves no reply adopted from the thread is pending; a missing count proves
  // nothing. A recovered uncertain reply may postdate the count, so it is always checked.
  const landing: Landing = {
    unconfirmed: known.length > 0 || (adopted.length > 0 && (pendingCount ?? 1) > 0),
    refused: [],
    pending: [],
  };

  if (stopped)
    setPendingOps(result, [
      ...replyIds.map((id) => ({ kind: "p" as const, id })),
      ...resolveThreadIds.map((id) => ({ kind: "r" as const, id })),
      ...dismissReviewIds.map((id) => ({ kind: "d" as const, id })),
      ...minimizeCommentIds.map((id) => ({ kind: "m" as const, id })),
    ]);
  else
    await bulkApply(
      replyIds,
      resolveThreadIds,
      minimizeCommentIds,
      dismissReviewIds,
      opts.dismissMessage ?? "",
      result,
      { repo, pr },
      preloadedEvidence,
      landing,
    );

  if (stopped) {
    // Nothing was written, so there is nothing to check afterwards.
  } else if (result.rateLimit || result.sessionRefusal) {
    // The run stopped: send nothing more, but say what is left unknown.
    if (landing.unconfirmed && result.repliedThreads.length) {
      result.errors.push(
        "Replies were written, but the run stopped before Shepherd could check whether they joined an unpublished pending review.",
      );
      pendingSteps.push(unknownPendingStep(false));
    }
    if (landing.refused.length)
      result.errors.push(
        "GitHub refused some replies because this login holds a pending review on the PR, and the run stopped before Shepherd could check or publish that review.",
      );
  } else if (landing.unconfirmed || landing.refused.length) {
    pendingSteps.push(...(await publishLandedReplies(repo, pr, result, landing)));
  }
  // Kept even after a session refusal; a reply already among the pending IDs is retried there.
  const refused = landing.refused.filter((id) => !result.unrepliedThreads?.includes(id));
  const refusedStep = refused.length
    ? `Once this login holds no pending review on the PR, rerun this command with only --reply-thread-ids ${refused.join(",")} and the same --message.`
    : undefined;

  if (result.sessionRefusal)
    result.instructions = [
      "Restore GitHub access for this session using the proxy instructions above.",
      "Retry only the pending IDs listed above.",
    ];
  else if (result.deniedIds?.length)
    result.instructions = [
      `GitHub denied ${result.deniedIds.map((id) => `\`${id}\``).join(", ")}. Shepherd omits ${result.deniedIds.length === 1 ? "it" : "them"} from later commands until edited, so do not retry, escalate, or route around ${result.deniedIds.length === 1 ? "it" : "them"}.`,
      "Rerun Shepherd with the same options and continue from its output.",
    ];
  if (pendingSteps.length && !result.sessionRefusal)
    result.instructions = [...(result.instructions ?? []), ...pendingSteps];
  if (refusedStep) result.instructions = [...(result.instructions ?? []), refusedStep];

  return result;
}

/** Records a failure of the pending-review step, keeping a quota stop or session refusal. */
function recordPendingFailure(result: ResolveResult, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  if (isRestSessionRefusal(error)) {
    result.sessionRefusal = message;
    return;
  }
  const stop = rateLimitFromError(error, message);
  if (stop) {
    result.errors.push(`rate limit: ${stop.message}`);
    result.rateLimit = stop;
    return;
  }
  result.errors.push(`Publishing this login's pending reviews failed: ${message}`);
}

async function settlePendingReviews(repo: RepoInfo, pr: number, result: ResolveResult) {
  const outcome = await publishShepherdPendingReviews(repo, pr).catch(
    (error: unknown): PendingReviewOutcome => ({
      published: [],
      foreign: [],
      stuck: [],
      missing: [],
      held: {},
      error,
    }),
  );
  if (outcome.published.length)
    result.publishedPendingReviews = [
      ...(result.publishedPendingReviews ?? []),
      ...outcome.published,
    ];
  if (outcome.error !== undefined) recordPendingFailure(result, outcome.error);
  return outcome;
}

/**
 * Before replying while the preflight counted pending reviews: publishes pr-shepherd's, and
 * returns true (send nothing) when a person's draft or an unpublished one remains, since every
 * reply would join it.
 */
async function publishBeforeReplying(
  repo: RepoInfo,
  pr: number,
  result: ResolveResult,
  steps: string[],
): Promise<boolean> {
  const before = await settlePendingReviews(repo, pr, result);
  if (before.foreign.length) {
    const named = before.foreign.join(", ");
    result.errors.push(
      `Nothing was sent: this login holds pending review ${named} on this PR, which is empty or holds text pr-shepherd did not write. GitHub would add these replies to it, unpublished.`,
    );
    steps.push(
      `Ask the user to submit or discard pending review ${named} on GitHub; do not do either yourself.`,
      "Then rerun this command unchanged.",
    );
    return true;
  }
  if (before.error === undefined && !before.stuck.length) return false;
  if (before.missing.length)
    result.errors.push(
      `Pending review ${before.missing.join(", ")} was discarded, which deleted the replies it held.`,
    );
  if (before.stuck.length)
    result.errors.push(
      `Nothing was sent: pending review ${before.stuck.join(", ")} is still unpublished, and replies would join it.`,
    );
  if (!result.rateLimit && !result.sessionRefusal) steps.push("Rerun this command unchanged.");
  return true;
}

/** Whether replies may sit in, or were refused because of, this login's pending review. */
interface Landing {
  /** A reply GitHub reported as PENDING, or an adopted reply that may be one. */
  unconfirmed: boolean;
  /** Replies GitHub reported as PENDING in this run: the thread, and the reply's comment ID. */
  pending: Array<{ thread: string; comment: string }>;
  /** Threads whose reply REST refused because the login holds a pending review on the PR. */
  refused: string[];
}

/** For replies that may sit in a review Shepherd could not publish or read; `others` after a resend step. */
const unknownPendingStep = (others: boolean) =>
  `Do not resend ${others ? "any other replied thread" : "the replied threads listed above"}. Tell the user that they may sit in an unpublished pending review of this login on the PR, which they can submit on GitHub.`;

/**
 * After replies that may have joined a pending review (concurrent replies from one login can leave
 * one behind), publishes pr-shepherd's pending reviews. The replies are written either way, so a
 * failure here is reported without marking them unreplied, which would resend them.
 */
async function publishLandedReplies(
  repo: RepoInfo,
  pr: number,
  result: ResolveResult,
  { pending }: Landing,
): Promise<string[]> {
  const after = await settlePendingReviews(repo, pr, result);
  const steps: string[] = [];
  // Name the replies these reviews held when read. An adopted reply, or one GitHub reported as
  // pending but not found in them, cannot be placed, so the caller checks GitHub instead.
  const resend = (reviews: string[]) => {
    const held = new Set(reviews.flatMap((id) => after.held[id] ?? []));
    const threads = pending.filter((reply) => held.has(reply.comment)).map((r) => r.thread);
    return threads.length
      ? `rerun this command with only --reply-thread-ids ${threads.join(",")} and the same --message`
      : "check each replied thread listed above on GitHub and resend only the replies that are gone";
  };
  if (after.foreign.length) {
    const named = after.foreign.join(", ");
    result.errors.push(
      `Replies may have joined pending review ${named}, which is empty or holds text pr-shepherd did not write, so Shepherd left it unpublished.`,
    );
    steps.push(
      `Ask the user to submit pending review ${named} on GitHub, which publishes the replies in it; do not submit or discard it yourself.`,
      `If the user submits it, do not resend any replied thread. If the user discards it instead, the replies in it are deleted: ${resend(after.foreign)}.`,
    );
  }
  if (after.missing.length) {
    result.errors.push(
      `Pending review ${after.missing.join(", ")} was discarded, which deleted the replies it held.`,
    );
    steps.push(`Do not resend any other replied thread; ${resend(after.missing)}.`);
  }
  // A review still pending, or none read at all: the replies may sit unpublished.
  const unread =
    after.error !== undefined &&
    !after.published.length &&
    !after.foreign.length &&
    !after.missing.length;
  if (after.stuck.length || unread) {
    if (after.stuck.length)
      result.errors.push(`Pending review ${after.stuck.join(", ")} is still unpublished.`);
    steps.push(unknownPendingStep(steps.length > 0));
  }
  return steps;
}

export async function autoResolveThreads(
  threadIds: string[],
): Promise<{ resolved: string[]; errors: string[] }> {
  if (threadIds.length === 0) return { resolved: [], errors: [] };
  const result: ResolveResult = {
    repliedThreads: [],
    resolvedThreads: [],
    minimizedComments: [],
    dismissedReviews: [],
    errors: [],
  };
  await bulkApply([], threadIds, [], [], "", result);
  if (result.sessionRefusal) throw new ShepherdError(result.sessionRefusal, EXIT.NOPERM);
  return { resolved: result.resolvedThreads, errors: result.errors };
}

export async function autoMinimizeComments(
  minimizeIds: string[],
): Promise<{ minimized: string[]; errors: string[] }> {
  if (minimizeIds.length === 0) return { minimized: [], errors: [] };
  const result: ResolveResult = {
    repliedThreads: [],
    resolvedThreads: [],
    minimizedComments: [],
    dismissedReviews: [],
    errors: [],
  };
  await bulkApply([], [], minimizeIds, [], "", result);
  if (result.sessionRefusal) throw new ShepherdError(result.sessionRefusal, EXIT.NOPERM);
  return { minimized: result.minimizedComments, errors: result.errors };
}

// Keep mutation batches small so rate-limit stops leave a precise pending list.
const BULK_CHUNK_SIZE = 10;

function buildBulkMutation(
  replyIds: string[],
  resolveIds: string[],
  minimizeIds: string[],
  dismissIds: string[],
  dismissMessage: string,
): string {
  const ops: string[] = [];
  const replyBody = addPrShepherdMarker(dismissMessage);

  for (let i = 0; i < replyIds.length; i++) {
    ops.push(
      `  p${i}: addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: ${JSON.stringify(replyIds[i])}, body: ${JSON.stringify(replyBody)} }) { comment { id state } }`,
    );
  }

  for (let i = 0; i < resolveIds.length; i++) {
    ops.push(
      `  r${i}: resolveReviewThread(input: { threadId: ${JSON.stringify(resolveIds[i])} }) { thread { isResolved } }`,
    );
  }

  for (let i = 0; i < dismissIds.length; i++) {
    ops.push(
      `  d${i}: dismissPullRequestReview(input: { pullRequestReviewId: ${JSON.stringify(dismissIds[i])}, message: ${JSON.stringify(dismissMessage)} }) { pullRequestReview { state } }`,
    );
  }

  for (let i = 0; i < minimizeIds.length; i++) {
    ops.push(
      `  m${i}: minimizeComment(input: { subjectId: ${JSON.stringify(minimizeIds[i])}, classifier: RESOLVED }) { minimizedComment { isMinimized } }`,
    );
  }

  return `mutation BulkApply {\n${ops.join("\n")}\n}`;
}

async function bulkApply(
  replyIds: string[],
  resolveIds: string[],
  minimizeIds: string[],
  dismissIds: string[],
  dismissMessage: string,
  result: ResolveResult,
  context?: { repo: RepoInfo; pr: number },
  firstChunkEvidence?: Map<string, ReplyEvidence>,
  landing?: Landing,
): Promise<void> {
  const allOps: ResolveMutationOp[] = [
    ...replyIds.map((id) => ({ kind: "p" as const, id })),
    ...resolveIds.map((id) => ({ kind: "r" as const, id })),
    ...dismissIds.map((id) => ({ kind: "d" as const, id })),
    ...minimizeIds.map((id) => ({ kind: "m" as const, id })),
  ];

  for (let i = 0; i < allOps.length; i += BULK_CHUNK_SIZE) {
    const chunk = allOps.slice(i, i + BULK_CHUNK_SIZE);
    // eslint-disable-next-line no-await-in-loop
    const stopped = await bulkApplyChunk(
      chunk.filter((o) => o.kind === "r").map((o) => o.id),
      chunk.filter((o) => o.kind === "p").map((o) => o.id),
      chunk.filter((o) => o.kind === "m").map((o) => o.id),
      chunk.filter((o) => o.kind === "d").map((o) => o.id),
      dismissMessage,
      result,
      i + BULK_CHUNK_SIZE < allOps.length,
      context,
      i === 0 ? firstChunkEvidence : undefined,
      landing,
    );
    if (stopped) {
      setPendingOps(result, allOps.slice(i));
      return;
    }
  }
}

async function bulkApplyChunk(
  resolveIds: string[],
  replyIds: string[],
  minimizeIds: string[],
  dismissIds: string[],
  dismissMessage: string,
  result: ResolveResult,
  hasPendingAfter: boolean,
  context?: { repo: RepoInfo; pr: number },
  preloadedEvidence?: Map<string, ReplyEvidence>,
  landing?: Landing,
): Promise<boolean> {
  let data: Record<string, unknown> = {};
  let graphQlErrors: GraphQlErrorLike[] = [];
  let rateLimitStop: ResolveRateLimitStop | undefined;
  let suppressCurrentChunkErrors = false;
  let restStopped = false;
  let graphqlMutationAttempted = false;
  let replyEvidence = new Map<string, ReplyEvidence>();
  if (context && replyIds.length && getGithubTransport() === "graphql") {
    // Evidence is all-or-nothing per batch, as the standalone read is.
    if (replyIds.every((id) => preloadedEvidence?.has(id)))
      replyEvidence = new Map(replyIds.map((id) => [id, preloadedEvidence!.get(id)!]));
    else
      try {
        replyEvidence = await readReplyRecoveryEvidence(context.repo, context.pr, replyIds);
      } catch {
        /* Preserve explicit mutation eligibility when recovery evidence is unavailable. */
      }
  }
  try {
    const resp = await githubOperation(
      "BulkApply",
      async () => {
        const [graphqlReplies, graphqlResolves] = await Promise.all([
          Promise.all(replyIds.map(resolveGraphqlThreadId)),
          Promise.all(resolveIds.map(resolveGraphqlThreadId)),
        ]);
        graphqlMutationAttempted = true;
        return graphqlWithRateLimit<Record<string, unknown>>(
          buildBulkMutation(
            graphqlReplies,
            graphqlResolves,
            minimizeIds,
            dismissIds,
            dismissMessage,
          ),
          {},
          { allowPartialData: true },
        );
      },
      () =>
        applyRestReviewChunk({
          ...context,
          replyIds,
          resolveIds,
          minimizeIds,
          dismissIds,
          message: dismissMessage,
        }),
      { mutation: true },
    );
    if ("restStopped" in resp) restStopped = resp.restStopped === true;
    if ("deniedIds" in resp && Array.isArray(resp.deniedIds) && resp.deniedIds.length)
      (result.deniedIds ??= []).push(...(resp.deniedIds as string[]));
    if ("sessionRefusal" in resp && typeof resp.sessionRefusal === "string")
      result.sessionRefusal = resp.sessionRefusal;
    if ("pendingReviewRefused" in resp && landing)
      landing.refused.push(...(resp.pendingReviewRefused as string[]));
    data = resp.data;
    graphQlErrors = (resp.errors ?? []) as GraphQlErrorLike[];
    const graphQlErrorMessages = graphQlErrors.map((e) => e.message);
    suppressCurrentChunkErrors = restStopped || graphQlErrorMessages.some(isRateLimitMessage);
    rateLimitStop = rateLimitFromGraphQlResult(graphQlErrorMessages, {
      rateLimit: resp.rateLimit,
      retryAfterSeconds: "retryAfterSeconds" in resp ? resp.retryAfterSeconds : undefined,
      stopOnZeroRemaining: hasPendingAfter,
    });
  } catch (err) {
    if (isRestSessionRefusal(err)) throw err;
    const uncertainIds =
      err instanceof GitHubRequestError && err.status === 200
        ? uncertainReplyIds(replyIds, [], err.graphqlErrors ?? [])
        : replyIds;
    const ambiguous =
      isAmbiguousMutationError(err) ||
      (graphqlMutationAttempted &&
        err instanceof GitHubRequestError &&
        (isRetryableGraphQlInternal(err.graphqlErrors) ||
          (err.status === 200 && (!err.graphqlErrors?.length || uncertainIds.length > 0))));
    if (context && graphqlMutationAttempted && ambiguous)
      await rememberUncertainReplies(context, uncertainIds, dismissMessage, replyEvidence);
    const msg = err instanceof Error ? err.message : String(err);
    const stop = rateLimitFromError(err, msg);
    if (stop) {
      result.errors.push(`rate limit: ${stop.message}`);
      result.rateLimit = stop;
      return true;
    }
    for (const id of replyIds) result.errors.push(`${id}: ${msg}`);
    for (const id of resolveIds) result.errors.push(`${id}: ${msg}`);
    for (const id of minimizeIds) result.errors.push(`${id}: ${msg}`);
    for (const id of dismissIds) result.errors.push(`${id}: ${msg}`);
    return ambiguous;
  }

  for (let i = 0; i < replyIds.length; i++) {
    const id = replyIds[i];
    if (id === undefined) continue;
    const p = data[`p${i}`] as { comment?: { id?: string; state?: string } } | null | undefined;
    const error = mutationErrorMessage(graphQlErrors, `p${i}`);
    if (p?.comment?.id) {
      result.repliedThreads.push(id);
      // GraphQL adds a reply to the login's pending review and reports it as PENDING.
      if (landing && p.comment.state === "PENDING") {
        landing.unconfirmed = true;
        landing.pending.push({ thread: id, comment: p.comment.id });
      }
    } else if (!suppressCurrentChunkErrors || error) {
      result.errors.push(`${id}: ${error ?? "reply returned null or comment not created"}`);
    }
  }

  for (let i = 0; i < resolveIds.length; i++) {
    const r = data[`r${i}`] as { thread?: { isResolved?: boolean } } | null | undefined;
    if (r?.thread?.isResolved === true) result.resolvedThreads.push(resolveIds[i]!);
    else if (!suppressCurrentChunkErrors || mutationErrorMessage(graphQlErrors, `r${i}`))
      result.errors.push(
        `${resolveIds[i]}: ${mutationErrorMessage(graphQlErrors, `r${i}`) ?? "resolve returned null or thread not resolved"}`,
      );
  }

  for (let i = 0; i < minimizeIds.length; i++) {
    const m = data[`m${i}`] as { minimizedComment?: { isMinimized?: boolean } } | null | undefined;
    if (m?.minimizedComment?.isMinimized === true) result.minimizedComments.push(minimizeIds[i]!);
    else if (!suppressCurrentChunkErrors || mutationErrorMessage(graphQlErrors, `m${i}`))
      result.errors.push(
        `${minimizeIds[i]}: ${mutationErrorMessage(graphQlErrors, `m${i}`) ?? "minimize returned null or comment not minimized"}`,
      );
  }

  const singleDismiss = dismissIds.length === 1;
  const commentedDismissErrorIndexes = new Set<number>();
  let hasUnmappedCommentedDismissError = false;
  for (const error of graphQlErrors) {
    if (!isCommentedDismissError(error.message)) continue;
    const alias = dismissErrorAliasIndex(error);
    if (alias === undefined) {
      hasUnmappedCommentedDismissError = true;
      continue;
    }
    commentedDismissErrorIndexes.add(alias);
  }

  for (let i = 0; i < dismissIds.length; i++) {
    const d = data[`d${i}`] as { pullRequestReview?: { state?: string } } | null | undefined;
    if (d?.pullRequestReview != null) result.dismissedReviews.push(dismissIds[i]!);
    else if (!suppressCurrentChunkErrors || mutationErrorMessage(graphQlErrors, `d${i}`))
      result.errors.push(
        commentedDismissErrorIndexes.has(i) || (singleDismiss && hasUnmappedCommentedDismissError)
          ? dismissReviewNonDismissibleMessage(dismissIds[i]!)
          : `${dismissIds[i]}: ${mutationErrorMessage(graphQlErrors, `d${i}`) ?? "dismiss returned null"}`,
      );
  }

  const internalFailure = graphqlMutationAttempted && isRetryableGraphQlInternal(graphQlErrors);
  const uncertainIds = graphqlMutationAttempted
    ? uncertainReplyIds(replyIds, result.repliedThreads, graphQlErrors)
    : [];
  if (context && uncertainIds.length) {
    await rememberUncertainReplies(context, uncertainIds, dismissMessage, replyEvidence);
  }

  if (rateLimitStop) {
    result.errors.push(`rate limit: ${rateLimitStop.message}`);
    result.rateLimit = rateLimitStop;
    return true;
  }

  if (result.sessionRefusal) return true;

  return restStopped || internalFailure || uncertainIds.length > 0;
}

function dismissErrorAliasIndex(error: GraphQlErrorLike): number | undefined {
  if (!Array.isArray(error.path)) return undefined;
  const alias = error.path.find((part) => typeof part === "string" && /^d\d+$/.test(part));
  if (typeof alias !== "string") return undefined;
  const parsed = Number.parseInt(alias.slice(1), 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}
