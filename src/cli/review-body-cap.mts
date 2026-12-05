import { fenceOpener, HEAD_FRACTION, isFenceCloser, type FenceOpener } from "./body-truncate.mts";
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
  return { ...review, body: boundedCut(shown, maxChars, marker) };
}

/** The fence still open after each line, or null. */
function openFences(lines: string[]): (FenceOpener | null)[] {
  let fence: FenceOpener | null = null;
  return lines.map((line) => {
    const trimmed = line.trim();
    if (fence) {
      if (isFenceCloser(trimmed, fence)) fence = null;
    } else {
      fence = fenceOpener(trimmed);
    }
    return fence;
  });
}

const fenceLine = (fence: FenceOpener) => fence.char.repeat(fence.len);

/**
 * A head (70% of `maxChars`) and a tail (the rest) on line boundaries around `marker`, never longer
 * than `maxChars` plus the marker and fence lines. A cut inside a code block closes the fence at
 * the end of the head and reopens it at the start of the tail, so the block cannot swallow the
 * marker and the review's closing text still shows.
 */
function boundedCut(
  body: string,
  maxChars: number,
  marker: (elidedChars: number) => string,
): string {
  const lines = body.split("\n");
  const open = openFences(lines);
  const headBudget = Math.ceil(maxChars * HEAD_FRACTION);
  const tailBudget = maxChars - headBudget;
  let headEnd = -1;
  let used = 0;
  while (headEnd + 1 < lines.length && used + lines[headEnd + 1]!.length + 1 <= headBudget) {
    headEnd++;
    used += lines[headEnd]!.length + 1;
  }
  let tailStart = lines.length;
  used = 0;
  while (tailStart - 1 > headEnd && used + lines[tailStart - 1]!.length + 1 <= tailBudget) {
    tailStart--;
    used += lines[tailStart]!.length + 1;
  }
  const head =
    headEnd >= 0 ? lines.slice(0, headEnd + 1).join("\n") : lines[0]!.slice(0, headBudget);
  // A last line too long for the tail budget keeps its end rather than dropping the whole tail.
  const last = lines.length - 1;
  const slicedLast = tailStart > last && last > headEnd && tailBudget > 0;
  const tailFrom = slicedLast ? last : tailStart;
  const tail = slicedLast ? lines[last]!.slice(-tailBudget) : lines.slice(tailStart).join("\n");
  const headFence = headEnd >= 0 ? open[headEnd] : null;
  const tailFence = tail !== "" && tailFrom > 0 ? open[tailFrom - 1] : null;
  const parts = [
    headFence ? `${head}\n${fenceLine(headFence)}` : head,
    marker(body.length - head.length - tail.length),
  ];
  if (tail !== "") parts.push(tailFence ? `${fenceLine(tailFence)}\n${tail}` : tail);
  return parts.join("\n\n");
}
