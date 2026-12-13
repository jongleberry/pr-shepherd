import { parseCreatedAt } from "./batch-parser-helpers.mts";

const PULL_REQUEST_EVENTS = new Set(["pull_request", "pull_request_target"]);

type PushCheckNode = {
  __typename?: string;
  checkSuite?: {
    createdAt?: string | null;
    workflowRun?: { event?: string | null; createdAt?: string | null } | null;
  } | null;
};

/**
 * Whether a removed merge-queue commit still belongs to the current PR head.
 *
 * A merge-commit queue lists that head as a parent. Squash and rebase queues
 * build a one-parent commit on the base, so parent identity cannot show a
 * later push. Missing parents are unverifiable: GitHub keeps returning the
 * latest removal after the synthetic commit is gone. A one-parent removal is
 * stale once this head reached the PR after the removal (see `headArrivalUnix`).
 * A force-push after the removal makes any removal stale, even one whose
 * parents list the head: that SHA was pushed back for a new attempt.
 *
 * The exception is a stack-split removal (`isStackSplitRemovalReason`): the queue removes those
 * layers before building a queue commit, so it never has parents. It applies while this head
 * provably reached the PR no later than the removal (#984).
 */
export function queueRemovalAppliesToHead(
  input: HeadTimes & {
    parentOids: readonly string[] | null | undefined;
    headOid: string;
    removedAtUnix?: number;
    /** The raw removal reason; only a stack-split reason makes a commitless removal current. */
    reason?: string | null;
  },
): boolean {
  const parents = input.parentOids ?? [];
  const removedAt = positive(input.removedAtUnix);
  const forcePushedAt = positive(input.headForcePushedAtUnix);
  if (parents.length === 0) {
    if (!isStackSplitRemovalReason(input.reason) || removedAt === undefined) return false;
    const arrivedAt = headArrivalUnix(input);
    return arrivedAt !== undefined && arrivedAt <= removedAt;
  }
  // The same SHA force-pushed back after the removal starts a new tenure.
  if (removedAt !== undefined && forcePushedAt !== undefined && forcePushedAt > removedAt)
    return false;
  if (parents.includes(input.headOid)) return true;
  if (parents.length > 1) return false;
  if (removedAt === undefined) return true;
  const arrivedAt = headArrivalUnix(input);
  return arrivedAt === undefined || arrivedAt <= removedAt;
}

/**
 * Whether GitHub's queue removed a native-stack layer because of the stack itself rather than
 * the layer's code: observed as `invalid_merge_commit` and `stack_out_of_order` when one stack
 * request landed only the lower layers (#984), and `stack_invalidated`.
 */
export function isStackSplitRemovalReason(reason: string | null | undefined): boolean {
  const raw = reason?.toLowerCase();
  return (
    raw === "invalid_merge_commit" || raw === "stack_out_of_order" || raw === "stack_invalidated"
  );
}

/**
 * Whether the removed queue commit was built on the base branch's current tip. The queue commit
 * is the head combined with the base, so a parent equal to the live tip means the same head on
 * the same base would test the same tree: updating the head from the base changes nothing. An
 * unknown tip or missing parents are unverifiable, so the answer is false.
 */
export function queueCommitOnBaseTip(
  parentOids: readonly string[] | null | undefined,
  baseTipOid: string | undefined,
): boolean {
  return baseTipOid !== undefined && baseTipOid !== "" && (parentOids ?? []).includes(baseTipOid);
}

/** One queue removal from the PR's timeline: when it happened and the parents of its queue commit. */
export interface QueueRemovalHistoryEntry {
  createdAtUnix: number;
  /** Absent when GitHub omitted the queue commit or its parents were not fully read. */
  parentOids?: readonly string[];
}

/**
 * Whether the latest removal is the only removal of the current head that sat on the base tip.
 * Removals since the head reached the PR count, except those whose queue commit provably sat on an
 * older tip. An entry with unknown parents counts, so unknown history never reads as "first". An
 * unknown head arrival, an unread or missing history, an incomplete read, or a latest removal
 * absent from the history answers false.
 */
export function isFirstRemovalOnBaseTip(input: {
  history: readonly QueueRemovalHistoryEntry[] | undefined;
  incomplete: boolean | undefined;
  headSinceUnix: number | undefined;
  baseTipOid: string | undefined;
  latestRemovalAtUnix: number;
}): boolean {
  if (input.history === undefined || input.incomplete || input.headSinceUnix === undefined)
    return false;
  const sinceHead = input.history.filter((entry) => entry.createdAtUnix >= input.headSinceUnix!);
  const onThisTip = sinceHead.filter(
    (entry) =>
      !entry.parentOids?.length || queueCommitOnBaseTip(entry.parentOids, input.baseTipOid),
  );
  return onThisTip.length === 1 && onThisTip[0]!.createdAtUnix === input.latestRemovalAtUnix;
}

type HeadTimes = {
  headCommittedAtUnix?: number | null;
  headPushedAtUnix?: number;
  headForcePushedAtUnix?: number;
};

/**
 * When the current head reached the PR. The earliest pull_request check on the
 * head is its push time, but it can come from an earlier tenure of a commit
 * that was later force-pushed back, so the latest force-push wins when it is
 * later. Without a check time, the committer time is the fallback, again
 * superseded by a later force-push. A committer clock that runs ahead only
 * matters in that fallback.
 */
export function headArrivalUnix(input: HeadTimes): number | undefined {
  const pushedAt = positive(input.headPushedAtUnix) ?? positive(input.headCommittedAtUnix);
  const forcePushedAt = positive(input.headForcePushedAtUnix);
  if (pushedAt === undefined) return forcePushedAt;
  return forcePushedAt === undefined ? pushedAt : Math.max(pushedAt, forcePushedAt);
}

function positive(value: number | null | undefined): number | undefined {
  return value !== undefined && value !== null && value > 0 ? value : undefined;
}

/** Latest head-ref force-push time from a `headRefForcePushes` timeline field. */
export function forcePushUnix(
  field: { nodes: Array<{ createdAt: string }> } | null | undefined,
): number | undefined {
  const raw = field?.nodes[0]?.createdAt;
  return raw ? positive(parseCreatedAt(raw)) : undefined;
}

/** Earliest pull_request check-suite time on the head commit, when one exists. */
export function headPushUnixFromCheckNodes(
  nodes: readonly (PushCheckNode | null)[] | null | undefined,
): number | undefined {
  let earliest: number | undefined;
  for (const node of nodes ?? []) {
    if (node?.__typename !== "CheckRun") continue;
    const run = node.checkSuite?.workflowRun;
    const event = run?.event;
    if (event == null || !PULL_REQUEST_EVENTS.has(event)) continue;
    const raw = node.checkSuite?.createdAt || run?.createdAt;
    if (!raw) continue;
    const at = parseCreatedAt(raw);
    if (at <= 0) continue;
    if (earliest === undefined || at < earliest) earliest = at;
  }
  return earliest;
}
