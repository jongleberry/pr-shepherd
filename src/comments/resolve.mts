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
import { waitForSha } from "./sha-poll.mts";
import { githubOperation, getGithubTransport } from "../github/transport.mts";
import { resolveGraphqlThreadId } from "../github/rest-identities.mts";
import { applyRestReviewChunk, isAmbiguousMutationError } from "./rest-review-mutations.mts";
import { sendRepliesThroughRest } from "./rest-first-replies.mts";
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

/** A reply comment GitHub left `PENDING` outside any pending review (issue 967). */
export interface StrandedReply {
  threadId: string;
  commentId: string;
}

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
  /** This login holds a pending review on the PR: the batch stopped, and the PR is the user's. */
  pendingReview?: true;
  /** Another `apply review` with replies on this PR held the reply lock: nothing was sent. */
  replyLockBusy?: true;
  /** Earlier replies only this login can see, which nothing can publish; the reply is resent. */
  strandedReplies?: StrandedReply[];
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

  // A known pending review hands off first: waiting for the head would only delay it.
  if (preflight?.pendingReviews) {
    setPendingOps(result, [
      ...replyThreadIds.map((id) => ({ kind: "p" as const, id })),
      ...resolveThreadIds.map((id) => ({ kind: "r" as const, id })),
      ...dismissReviewIds.map((id) => ({ kind: "d" as const, id })),
      ...minimizeCommentIds.map((id) => ({ kind: "m" as const, id })),
    ]);
    result.errors.push(
      "Nothing was sent: this login holds a pending review on this PR, and GitHub would add these replies to it, where only this login can see them.",
    );
    result.pendingReview = true;
    result.instructions = [...PENDING_REVIEW_HANDOFF];
    return result;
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
  const scanned = opts.adoptExistingReplies
    ? await findExistingReplies(
        { repo, pr },
        replyThreadIds.filter((id) => !known.adopted.includes(id) && !known.inDraft.includes(id)),
        opts.dismissMessage ?? "",
        preloadedEvidence,
      )
    : { found: [], inDraft: [], stranded: [] };
  const stranded = [...known.stranded, ...scanned.stranded].filter(
    (reply, index, all) => all.findIndex((r) => r.commentId === reply.commentId) === index,
  );
  if (stranded.length) result.strandedReplies = stranded;
  // Issue 948: a reply already sitting in this login's pending review is not published, so the
  // batch stops before anything is sent, a resolve of that thread included.
  const inDraft = [...known.inDraft, ...scanned.inDraft];
  if (inDraft.length) {
    setPendingOps(result, [
      ...replyThreadIds.map((id) => ({ kind: "p" as const, id })),
      ...resolveThreadIds.map((id) => ({ kind: "r" as const, id })),
      ...dismissReviewIds.map((id) => ({ kind: "d" as const, id })),
      ...minimizeCommentIds.map((id) => ({ kind: "m" as const, id })),
    ]);
    handOffPendingReview(
      result,
      { pending: inDraft, refused: [] },
      `Nothing was sent: the earlier replies to ${inDraft.join(", ")} are in this login's pending review on this PR, where only this login can see them.`,
    );
    addStrandedCleanup(result);
    return result;
  }
  const adopted = [...known.adopted, ...scanned.found];
  result.repliedThreads.push(...adopted);
  trackAdoptedReplyThreads(result, adopted);

  const landing: Landing = { pending: [], refused: [] };
  await bulkApply(
    replyThreadIds.filter((id) => !adopted.includes(id)),
    resolveThreadIds,
    minimizeCommentIds,
    dismissReviewIds,
    opts.dismissMessage ?? "",
    result,
    { repo, pr },
    preloadedEvidence,
    landing,
  );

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
  if (landing.pending.length || landing.refused.length)
    handOffPendingReview(
      result,
      landing,
      `GitHub added the replies to ${landing.pending.join(", ")} to this login's pending review on this PR, where only this login can see them.`,
    );

  addStrandedCleanup(result);
  return result;
}

/** One optional numbered step per stranded reply: the command that deletes it (issue 967). */
function addStrandedCleanup(result: ResolveResult): void {
  if (!result.strandedReplies?.length) return;
  result.instructions = [
    ...(result.instructions ?? []),
    ...result.strandedReplies.map(
      ({ threadId, commentId }) =>
        `Optional: delete the stranded copy \`${commentId}\` on \`${threadId}\`, which only this login can see: \`gh api graphql -f query='mutation { deletePullRequestReviewComment(input: { id: "${commentId}" }) { clientMutationId } }'\``,
    ),
  ];
}

/** Stop the batch and hand the PR to the user: replies met this login's pending review. */
function handOffPendingReview(result: ResolveResult, landing: Landing, inDraft: string): void {
  result.pendingReview = true;
  if (landing.pending.length) result.errors.push(inDraft);
  if (landing.refused.length)
    result.errors.push(
      `GitHub refused the replies to ${landing.refused.join(", ")} because this login holds a pending review on this PR.`,
    );
  result.instructions = [
    ...PENDING_REVIEW_HANDOFF,
    ...(landing.pending.length
      ? [
          `Tell the user that the replies to ${landing.pending.join(", ")} are in that review: submitting it publishes them, and discarding it deletes them, so to discard it, copy those replies first and post them on their threads afterwards.`,
        ]
      : []),
  ];
}

/**
 * Issue 943: a reply that names no review joins this login's pending review when one exists,
 * where only the login can see it. A PR in that state is the user's to finish, not Shepherd's.
 */
const PENDING_REVIEW_HANDOFF = [
  "Stop shepherding this PR: do not rerun Shepherd or this command.",
  "Tell the user that this login holds a pending review on the PR, which GitHub adds every reply from this login to, and ask them to submit or discard it on GitHub before shepherding resumes.",
];

/** Replies that met this login's pending review, by thread ID. */
interface Landing {
  /** GraphQL added the reply to the pending review: written, but visible only to this login. */
  pending: string[];
  /** REST refused the reply because of the pending review: not written. */
  refused: string[];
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
/**
 * GitHub runs aliased reply mutations one after another, about one a second, and a 10-reply
 * request hit the gateway's 502 timeout partway through (issue 967). Replies that fall back to
 * GraphQL go at most this many to a request; REST replies are one request each anyway.
 */
const REPLY_CHUNK_SIZE = 3;

/** Split ops into requests of at most `BULK_CHUNK_SIZE` ops, `REPLY_CHUNK_SIZE` of them replies. */
function chunkOps(ops: ResolveMutationOp[]): ResolveMutationOp[][] {
  const chunks: ResolveMutationOp[][] = [];
  let chunk: ResolveMutationOp[] = [];
  let replies = 0;
  for (const op of ops) {
    if (chunk.length === BULK_CHUNK_SIZE || (op.kind === "p" && replies === REPLY_CHUNK_SIZE)) {
      chunks.push(chunk);
      chunk = [];
      replies = 0;
    }
    chunk.push(op);
    if (op.kind === "p") replies++;
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}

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
      `  p${i}: addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: ${JSON.stringify(replyIds[i])}, body: ${JSON.stringify(replyBody)} }) { comment { id state pullRequestReview { state } } }`,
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

  let start = 0;
  for (const chunk of chunkOps(allOps)) {
    const end = start + chunk.length;
    // eslint-disable-next-line no-await-in-loop
    const stopped = await bulkApplyChunk(
      chunk.filter((o) => o.kind === "r").map((o) => o.id),
      chunk.filter((o) => o.kind === "p").map((o) => o.id),
      chunk.filter((o) => o.kind === "m").map((o) => o.id),
      chunk.filter((o) => o.kind === "d").map((o) => o.id),
      dismissMessage,
      result,
      end < allOps.length,
      context,
      start === 0 ? firstChunkEvidence : undefined,
      landing,
    );
    if (stopped) {
      setPendingOps(result, allOps.slice(start));
      return;
    }
    start = end;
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
    const others = resolveIds.length + minimizeIds.length + dismissIds.length > 0;
    const sent = await sendRepliesThroughRest(
      context,
      replyIds,
      dismissMessage,
      result,
      landing?.refused ?? [],
      hasPendingAfter || others,
    );
    // A stop withholds the chunk's resolves too: one could hide a reply that was never posted.
    if (sent.stopped) return true;
    replyIds = sent.graphqlIds;
    if (!replyIds.length && !others) return false;
  }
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

  const strandedHere: string[] = [];
  for (let i = 0; i < replyIds.length; i++) {
    const id = replyIds[i];
    if (id === undefined) continue;
    const p = data[`p${i}`] as
      | { comment?: { id?: string; state?: string; pullRequestReview?: { state?: string } | null } }
      | null
      | undefined;
    // A review GraphQL could not read is unknown, not absent: treat the reply as in a draft.
    const reviewUnread = graphQlErrors.some(
      (e) => Array.isArray(e.path) && e.path[0] === `p${i}` && e.path.includes("pullRequestReview"),
    );
    if (
      p?.comment?.id &&
      p.comment.state === "PENDING" &&
      p.comment.pullRequestReview?.state !== "PENDING" &&
      !reviewUnread
    ) {
      strandedHere.push(id);
      (result.strandedReplies ??= []).push({ threadId: id, commentId: p.comment.id });
      result.errors.push(
        `${id}: GitHub left the reply \`${p.comment.id}\` pending outside any pending review, where only this login can see it; rerun apply review for this thread to post it again.`,
      );
    } else if (p?.comment?.id) {
      result.repliedThreads.push(id);
      if (p.comment.state === "PENDING") landing?.pending.push(id);
    } else if (!suppressCurrentChunkErrors || mutationErrorMessage(graphQlErrors, `p${i}`))
      result.errors.push(
        `${id}: ${mutationErrorMessage(graphQlErrors, `p${i}`) ?? "reply returned null or comment not created"}`,
      );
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
  // A stranded reply's outcome is known: it did not publish, so no recovery record holds it back.
  const uncertainIds = graphqlMutationAttempted
    ? uncertainReplyIds(replyIds, [...result.repliedThreads, ...strandedHere], graphQlErrors)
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

  // A reply that joined a pending review means every later one would too: stop the batch.
  const joinedPending = !!landing && landing.pending.length > 0;
  // A stranded reply stops it too: a later chunk could resolve that thread without its reply.
  return (
    restStopped ||
    internalFailure ||
    uncertainIds.length > 0 ||
    joinedPending ||
    strandedHere.length > 0
  );
}

function dismissErrorAliasIndex(error: GraphQlErrorLike): number | undefined {
  if (!Array.isArray(error.path)) return undefined;
  const alias = error.path.find((part) => typeof part === "string" && /^d\d+$/.test(part));
  if (typeof alias !== "string") return undefined;
  const parsed = Number.parseInt(alias.slice(1), 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}
