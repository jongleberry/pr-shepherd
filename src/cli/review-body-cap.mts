import {
  fenceOpener,
  isFenceCloser,
  truncateBodyWith,
  type FenceOpener,
} from "./body-truncate.mts";
import { displayBody } from "./display-body.mts";

const REVIEW_URL_RE =
  /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)#pullrequestreview-(\d+)$/;

/**
 * A `gh` command that prints a review's full body: REST when the review URL is known (the REST
 * transport reads it, and GraphQL can be refused there), otherwise GraphQL by node ID.
 */
function reviewViewCommand(id: string, url?: string): string {
  const match = url === undefined ? null : REVIEW_URL_RE.exec(url);
  if (match) {
    const [, owner, repo, pr, reviewId] = match;
    return `gh api repos/${owner}/${repo}/pulls/${pr}/reviews/${reviewId} --jq .body`;
  }
  return `gh api graphql -f query='query { node(id: "${id}") { ... on PullRequestReview { body } } }' --jq .data.node.body`;
}

/**
 * Caps a review body at `maxChars` of GitHub-visible text (`0` disables the cap). An over-cap body
 * keeps a head and a tail around a notice that names the review ID and the cap, and gives the
 * command that prints the full text. A body within the cap is returned unchanged.
 */
export function capReviewBody<T extends { id: string; body: string; url?: string }>(
  review: T,
  maxChars: number,
): T {
  if (maxChars <= 0) return review;
  const shown = displayBody(review.body);
  if (shown.length <= maxChars) return review;
  const marker = (elided: number) =>
    `[…${elided} chars elided — reviewId=${review.id} is over the ${maxChars}-char cap; read the full review with: ${reviewViewCommand(review.id, review.url)}]`;
  const body = truncateBodyWith(shown, maxChars, marker);
  return { ...review, body: body === shown ? headOnly(shown, maxChars, marker) : body };
}

/**
 * The head of `body` within `maxChars`, then `marker`: the fallback when no fence-safe head and
 * tail exist (both cuts land inside one long code block). A fence still open at the cut is
 * closed so it cannot swallow the marker or anything rendered after it.
 */
function headOnly(body: string, maxChars: number, marker: (elidedChars: number) => string): string {
  const lines = body.split("\n");
  const kept: string[] = [];
  let length = 0;
  let fence: FenceOpener | null = null;
  for (const line of lines) {
    if (length + line.length + 1 > maxChars) break;
    kept.push(line);
    length += line.length + 1;
    const trimmed = line.trim();
    if (fence) {
      if (isFenceCloser(trimmed, fence)) fence = null;
    } else {
      fence = fenceOpener(trimmed);
    }
  }
  if (kept.length === 0) kept.push(lines[0]!.slice(0, maxChars));
  const head = kept.join("\n");
  const closer = fence ? `\n${fence.char.repeat(fence.len)}` : "";
  return `${head}${closer}\n\n${marker(body.length - head.length)}`;
}
