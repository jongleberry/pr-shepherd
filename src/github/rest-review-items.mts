import type { ReviewThread } from "../types.mts";
import type { ShownComment, ShownItem, ShownThread } from "../types/show.mts";
import type { RepoInfo } from "./client.mts";
import { restCommentAuthorFields } from "./rest-comment-authorship.mts";
import { readRestFeedback, type RestComment } from "./rest-feedback-read.mts";
import { resolveRestThreadRoot, restThreadId } from "./rest-identities.mts";

export function shownThread(
  id: string,
  thread: Pick<ReviewThread, "isResolved" | "isOutdated" | "path" | "line" | "startLine">,
  comments: ShownThread["comments"],
): ShownThread {
  return {
    type: "thread",
    id,
    ...(thread.isResolved !== undefined && { isResolved: thread.isResolved }),
    ...(thread.isOutdated === true && { isOutdated: true as const }),
    path: thread.path,
    line: thread.line,
    startLine: thread.startLine,
    url: comments[0]?.url ?? "",
    comments,
  };
}

/** The REST half of `fetchReviewItems`. */
export async function fetchRestReviewItems(
  pr: number,
  repo: RepoInfo,
  ids: readonly string[],
): Promise<(ShownItem | null)[]> {
  const feedback = await readRestFeedback(pr, repo);
  const restBody = (raw: RestComment): Omit<ShownComment, "type"> => ({
    id: raw.node_id,
    ...restCommentAuthorFields(raw, feedback.viewerLogin),
    url: raw.html_url,
    body: raw.body ?? "",
  });
  return Promise.all(
    ids.map(async (id): Promise<ShownItem | null> => {
      const review = feedback.reviews.find((candidate) => candidate.node_id === id);
      if (review) return { type: "review", state: review.state, ...restBody(review) };
      const comment = [...feedback.issue, ...feedback.inline].find((c) => c.node_id === id);
      if (comment) return { type: "comment", ...restBody(comment) };
      let threadId: string;
      try {
        threadId = restThreadId(await resolveRestThreadRoot(repo, pr, id));
      } catch {
        return null; // No recorded identity ties this ID to a thread on this PR.
      }
      const thread = feedback.threads.find((candidate) => candidate.id === threadId);
      if (!thread) return null;
      const comments = (thread.comments ?? []).map((c) => ({
        id: c.id,
        author: c.author,
        authorType: c.authorType,
        ...(c.authorAssociation !== undefined && { authorAssociation: c.authorAssociation }),
        ...(c.viewerDidAuthor === true && { viewerDidAuthor: true as const }),
        url: c.url,
        body: c.body,
      }));
      return shownThread(id, thread, comments);
    }),
  );
}
