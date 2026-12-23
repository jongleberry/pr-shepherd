import type { ShowResult, ShownItem } from "../types/show.mts";
import {
  blockquote,
  renderAuthor,
  renderLinkedCode,
  renderThreadConversation,
} from "./list-formatters.mts";
import { renderLineRange } from "./suggestion-renderer.mts";

function statusTag(parts: (string | false | undefined)[]): string {
  const status = parts.filter(Boolean).join(", ");
  return status ? ` [status: ${status}]` : "";
}

function formatItem(item: ShownItem): string {
  if (item.type === "thread") {
    const root = item.comments[0];
    const location = item.path
      ? `\`${item.path}:${renderLineRange(item.startLine ?? undefined, item.line)}\``
      : "`(no location)`";
    const status = statusTag([
      item.isResolved !== undefined && (item.isResolved ? "resolved" : "unresolved"),
      item.isOutdated && "outdated",
      root?.isMinimized && "minimized",
    ]);
    const heading = `## ${renderLinkedCode(`threadId=${item.id}`, item.url)} — ${location}${status}`;
    if (!root) return heading;
    return `${heading}\n\n${renderThreadConversation({ ...root, ...item }, true)}`;
  }
  const author = renderAuthor(
    item.author,
    item.authorType,
    item.authorAssociation,
    item.viewerDidAuthor,
  );
  const label = item.type === "review" ? `reviewId=${item.id}` : `commentId=${item.id}`;
  const status = statusTag([item.type === "review" && item.state, item.isMinimized && "minimized"]);
  return `## ${renderLinkedCode(label, item.url)} (${author})${status}\n\n${blockquote(item.body)}`;
}

export function formatShowResult(result: ShowResult): string {
  const sections = [`# ${result.repo}#${result.pr} review items`, ...result.items.map(formatItem)];
  if (result.notFound) {
    sections.push(
      `## Not found on this PR\n\n${result.notFound.map((id) => `- \`${id}\``).join("\n")}`,
    );
  }
  return sections.join("\n\n");
}
