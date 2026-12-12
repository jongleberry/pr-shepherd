import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { mkdir, rm, writeFile } from "../state/guarded-fs.mts";
import { dirname } from "node:path";
import { resolvePrStatePath } from "../state/base.mts";
import { resolveRestThreadRoot } from "../github/rest-identities.mts";
import type { RepoInfo } from "../github/client.mts";
import { readReplyRecoveryEvidence, type ReplyEvidence } from "../github/reply-recovery-read.mts";
import { addPrShepherdMarker } from "./marker.mts";
import {
  prepareUnmappedIntents,
  rememberUnmappedIntent,
  type ReplyOutcomes,
} from "./uncertain-reply-guards.mts";

interface ReplyContext {
  repo: RepoInfo;
  pr: number;
}
const adoptedReplies = new WeakMap<object, readonly string[]>();
export function trackAdoptedReplyThreads(result: object, ids: readonly string[]): void {
  adoptedReplies.set(result, ids);
}
export function adoptedReplyThreads(result: object): readonly string[] {
  return adoptedReplies.get(result) ?? [];
}

async function paths(context: ReplyContext, id: string, message: string): Promise<string[]> {
  const identities = [id];
  try {
    identities.push(`rest-thread-${await resolveRestThreadRoot(context.repo, context.pr, id)}`);
  } catch {}
  return [...new Set(identities)].map((identity) =>
    resolvePrStatePath(
      { owner: context.repo.owner, repo: context.repo.name, pr: context.pr },
      "uncertain-replies",
      `${createHash("sha256").update(`${identity}\n${message}`).digest("hex")}.json`,
    ),
  );
}

function uncertainMessage(undecided: { id: string; command: string }[]): string {
  return (
    `Previous GraphQL reply outcome is uncertain for ${undecided.length} thread(s): ${undecided.map((item) => item.id).join(", ")}; no duplicate reply was sent.\n` +
    "1. Inspect each complete thread transcript and verify whether the previous reply was delivered. If it was, rerun the same generated command with `--adopt-existing-replies`.\n" +
    "2. For each thread you verified was not delivered, with no request still in flight, clear only that thread's markers:\n" +
    undecided.map((item) => `   ${item.command}`).join("\n") +
    "\n3. Rerun the original reply command; do not clear all PR state or change the disposition to bypass this check."
  );
}

interface IntentRecord {
  id: string;
  message: string;
  viewer?: string;
  beforeIds?: string[];
  /** The recovered reply, confirmed published. */
  adoptedCommentId?: string;
  /** The recovered reply, last seen in this login's pending review (issue 947). */
  draftCommentId?: string;
}

/**
 * Settle every recorded intent against complete thread evidence before anything is sent; a found
 * reply is rechecked each run, since a discarded draft deletes it (issue 947). A known reply is
 * followed by comment ID (an edit keeps it), a new one by its marked body. Published is adopted,
 * a draft stops the batch, and a known reply gone with no new match is deleted, so it is resent.
 * Anything else throws as undecided, unless a reply in a draft already stops the batch.
 */
export async function assertReplyOutcomeKnown(
  context: ReplyContext,
  ids: string[],
  message: string,
): Promise<ReplyOutcomes> {
  await prepareUnmappedIntents(context, ids, message, paths);
  const recorded = new Map<string, { paths: string[]; record: IntentRecord }>();
  for (const id of ids) {
    const present: string[] = [];
    let record: IntentRecord | undefined;
    for (const path of await paths(context, id, message)) {
      try {
        const raw = await readFile(path, "utf8");
        present.push(path);
        const parsed = JSON.parse(raw) as IntentRecord | undefined;
        if (parsed && typeof parsed.id === "string" && typeof parsed.message === "string")
          record = parsed;
      } catch (error) {
        if (error instanceof SyntaxError) continue;
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    if (present.length) recorded.set(id, { paths: present, record: record ?? { id, message } });
  }
  const outcomes: ReplyOutcomes = { adopted: [], inDraft: [], stranded: [] };
  const undecided: { id: string; command: string }[] = [];
  const recordedIds = [...recorded.keys()];
  for (let offset = 0; offset < recordedIds.length; offset += 10) {
    const batch = recordedIds.slice(offset, offset + 10);
    let evidence: Map<string, ReplyEvidence> | null = null;
    try {
      evidence = await readReplyRecoveryEvidence(context.repo, context.pr, batch);
    } catch {
      /* Failed reads cannot authorize a duplicate reply. */
    }
    for (const id of batch) {
      const item = recorded.get(id)!;
      const record = item.record;
      const published =
        typeof record.adoptedCommentId === "string" &&
        record.adoptedCommentId !== "" &&
        record.message === message;
      const current = evidence?.get(id);
      const outcomePaths = [
        ...new Set([...item.paths, ...(await paths(context, record.id, message))]),
      ];
      // Unreadable evidence: a published reply keeps its adoption, as before; a reply last seen
      // in a draft, or never found, stays undecided.
      if (!current && published && !record.draftCommentId) {
        outcomes.adopted.push(id);
        continue;
      }
      const before = new Set(Array.isArray(record.beforeIds) ? record.beforeIds : []);
      const comparable = Boolean(
        current &&
        record.id &&
        record.message === message &&
        typeof record.viewer === "string" &&
        record.viewer &&
        Array.isArray(record.beforeIds) &&
        record.beforeIds.every((value) => typeof value === "string") &&
        current.viewer.toLowerCase() === record.viewer.toLowerCase(),
      );
      const matches = comparable
        ? current!.comments.filter(
            (comment) =>
              !before.has(comment.id) &&
              comment.body === addPrShepherdMarker(message) &&
              comment.author?.toLowerCase() === record.viewer!.toLowerCase(),
          )
        : [];
      const knownId = (published && record.adoptedCommentId) || record.draftCommentId;
      const known =
        comparable && knownId ? current!.comments.find((c) => c.id === knownId) : undefined;
      const reply = known ?? (matches.length === 1 ? matches[0] : undefined);
      if (reply?.stranded) {
        // Nothing can publish it, so the reply was never delivered: clear the record and resend.
        for (const path of outcomePaths) await rm(path, { force: true });
        outcomes.stranded.push({ threadId: id, commentId: reply.id });
        continue;
      }
      if (reply) {
        // Keep confirmed outcomes durable: another pending ID or a later resolve can still fail.
        const { adoptedCommentId: _published, draftCommentId: _draft, ...base } = record;
        const next: IntentRecord = reply.pending
          ? { ...base, draftCommentId: reply.id }
          : { ...base, adoptedCommentId: reply.id };
        for (const path of outcomePaths) await writeFile(path, JSON.stringify(next));
        (reply.pending ? outcomes.inDraft : outcomes.adopted).push(id);
        continue;
      }
      if (comparable && knownId && matches.length === 0) {
        // The reply was found before and is gone now: deleted with a discarded draft, or by hand.
        for (const path of outcomePaths) await rm(path, { force: true });
        continue;
      }
      const command = `rm -- ${outcomePaths.map((path) => `'${path.replaceAll("'", "'\\''")}'`).join(" ")}`;
      undecided.push({ id, command });
    }
  }
  if (undecided.length && !outcomes.inDraft.length) throw new Error(uncertainMessage(undecided));
  await prepareUnmappedIntents(context, ids, message, paths);
  return outcomes;
}

export async function rememberUncertainReplies(
  context: ReplyContext,
  ids: string[],
  message: string,
  evidence = new Map<string, ReplyEvidence>(),
): Promise<void> {
  for (const id of ids) {
    for (const path of await paths(context, id, message)) {
      await mkdir(dirname(path), { recursive: true });
      const baseline = evidence.get(id);
      await writeFile(
        path,
        JSON.stringify({
          id,
          message,
          recordedAt: Date.now(),
          ...(baseline && {
            viewer: baseline.viewer,
            beforeIds: baseline.comments.map((comment) => comment.id),
          }),
        }),
      );
    }
    await rememberUnmappedIntent(context, id, message);
  }
}
