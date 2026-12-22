import { addHeldReviewIds, readHeldReviewIds } from "../../state/held-review-seen.mts";
import { classifyItem, loadSeenMap } from "../../state/seen-comments.mts";
import { threadTranscriptBody } from "../../threads/transcript.mts";
import type { HeldReviewItem, IterateResult, ShepherdReport } from "../../types.mts";

function stateKey(result: IterateResult) {
  const [owner, repo] = result.repo.split("/") as [string, string];
  return { owner, repo, pr: result.pr };
}

/** The held items with the body their seen marker hashes. A thread is named by its newest comment. */
function heldItems(report: ShepherdReport, minimizeApprovals: boolean) {
  const { threads, comments } = report;
  // A bot review shown before comes back with an empty body, so its marker cannot be compared.
  const changesRequested = report.changesRequestedReviews.filter((review) => !review.staleBotCr);
  const ruleResolved = new Set(threads.ruleAutoResolveIds);
  return [
    ...[...threads.actionable, ...threads.resolutionOnly, ...threads.firstLook]
      .filter((thread) => !ruleResolved.has(thread.id))
      .map((thread) => {
        const { id, author, url } = thread.comments?.at(-1) ?? thread;
        const body = threadTranscriptBody(thread);
        return { seenId: thread.id, body, item: { kind: "thread" as const, id, author, url } };
      }),
    ...[...comments.actionable, ...comments.firstLook].map(({ id, author, url, body }) => ({
      seenId: id,
      body,
      item: { kind: "comment" as const, id, author, url },
    })),
    ...[
      ...changesRequested,
      ...report.firstLookSummaries,
      ...report.editedSummaries,
      // Approvals are held work only when `deferredWork` counts them.
      ...(minimizeApprovals ? report.approvedReviews : []),
    ].map(({ id, author, url, body }) => ({
      seenId: id,
      body,
      item: { kind: "review" as const, id, author, ...(url && { url }) },
    })),
  ];
}

/**
 * Names the review items a queued `wait` holds back that the caller has neither read nor been told
 * of. The action does not change.
 */
export async function attachHeldReviewNotice(
  result: IterateResult,
  report: ShepherdReport | undefined,
  minimizeApprovals: boolean,
): Promise<IterateResult> {
  if (result.action !== "wait" || !result.deferredWork || !report) return result;
  const key = stateKey(result);
  const [seen, noticed] = await Promise.all([loadSeenMap(key), readHeldReviewIds(key)]);
  const fresh = new Map<string, HeldReviewItem>();
  for (const { seenId, body, item } of heldItems(report, minimizeApprovals)) {
    if (!noticed.has(item.id) && classifyItem(seenId, body, seen) !== "unchanged")
      fresh.set(item.id, item);
  }
  return fresh.size === 0 ? result : { ...result, newHeldItems: [...fresh.values()] };
}

/**
 * Records the items a result names, so each is named once. True when there were some and they were
 * saved: `--until-terminal` returns on that, and never repeatedly when they cannot be saved.
 */
export async function recordHeldReviewNotice(result: IterateResult): Promise<boolean> {
  if (result.action !== "wait" || !result.newHeldItems) return false;
  return addHeldReviewIds(
    stateKey(result),
    result.newHeldItems.map((item) => item.id),
  );
}
