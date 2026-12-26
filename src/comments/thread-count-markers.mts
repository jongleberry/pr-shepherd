import { classifyItem, loadSeenMap, markCommentCount } from "../state/seen-comments.mts";
import { threadTranscriptBody } from "../threads/transcript.mts";
import type { ReviewThread } from "../types.mts";

/**
 * Record how many comments each acknowledged thread had, so the compact summary can tell that a
 * long thread gained a reply outside its window. Run after any seen markers the tick writes: a
 * thread whose transcript does not match its marker was not shown, and is skipped. That also makes
 * it safe on ticks that write no seen markers, such as a poll's debounce ticks.
 *
 * `threads` have rule-suppressed replies removed, as their marker hashes do. `fetchedThreads` keep
 * them, because GitHub's `totalCount` includes them. An unchanged thread is recorded again on every
 * full read; otherwise a suppressed reply would leave the summary waiting for a look that the
 * one-PR check never gives.
 */
export async function markThreadCommentCounts(
  key: { owner: string; repo: string; pr: number },
  threads: readonly ReviewThread[],
  fetchedThreads: readonly ReviewThread[],
): Promise<void> {
  const counts = new Map(fetchedThreads.map((thread) => [thread.id, thread.comments?.length]));
  const seen = await loadSeenMap(key);
  await Promise.allSettled(
    threads.flatMap((thread) => {
      const count = counts.get(thread.id);
      if (count === undefined) return [];
      if (classifyItem(thread.id, threadTranscriptBody(thread), seen) !== "unchanged") return [];
      return [markCommentCount(key, thread.id, count)];
    }),
  );
}
