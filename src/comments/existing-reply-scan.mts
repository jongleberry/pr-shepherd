import type { RepoInfo } from "../github/client.mts";
import { readReplyRecoveryEvidence, type ReplyEvidence } from "../github/reply-recovery-read.mts";
import { addPrShepherdMarker } from "./marker.mts";
import type { StrandedReply } from "./resolve.mts";

const BATCH = 10;

/**
 * Threads whose last comment is already this exact Shepherd reply from the authenticated viewer.
 *
 * A cloud session can lose its state directory between ticks, taking the uncertain-reply
 * records with it. With no local record to consult, GitHub is the only evidence of whether a
 * reply already landed, so the `apply review` commands Shepherd generates in durable-state
 * sessions opt in (`--adopt-existing-replies`) to checking it before posting. Direct apply
 * requests never run this scan. A failed read never blocks the reply: it only means this
 * safeguard had nothing to say. A batch fully covered by `preloaded` evidence (the
 * apply-review preflight, read with no wait since) skips its read. A matching reply GitHub reports
 * in this login's pending review is returned in `inDraft` instead: it is not published (issue 948).
 * One stranded outside any pending review is returned in `stranded`, and is posted again (issue 967).
 */
export async function findExistingReplies(
  context: { repo: RepoInfo; pr: number },
  ids: readonly string[],
  message: string,
  preloaded?: Map<string, ReplyEvidence>,
): Promise<{ found: string[]; inDraft: string[]; stranded: StrandedReply[] }> {
  const found: string[] = [];
  const inDraft: string[] = [];
  const stranded: StrandedReply[] = [];
  if (ids.length === 0) return { found, inDraft, stranded };
  const marked = addPrShepherdMarker(message);
  for (let offset = 0; offset < ids.length; offset += BATCH) {
    const batch = ids.slice(offset, offset + BATCH);
    try {
      const evidence = batch.every((id) => preloaded?.has(id))
        ? preloaded!
        : await readReplyRecoveryEvidence(context.repo, context.pr, batch);
      for (const id of batch) {
        const item = evidence.get(id);
        const last = item?.comments.at(-1);
        if (
          item &&
          last?.body === marked &&
          last.author?.toLowerCase() === item.viewer.toLowerCase()
        ) {
          if (last.stranded) stranded.push({ threadId: id, commentId: last.id });
          else (last.pending ? inDraft : found).push(id);
        }
      }
    } catch {
      /* Evidence is advisory here; the normal reply path still runs. */
    }
  }
  return { found, inDraft, stranded };
}
