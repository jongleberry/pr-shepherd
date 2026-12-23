import type { ShowResult, ShownItem } from "../types/show.mts";
import { blockquote, renderAuthor, renderLinkedCode } from "./list-formatters.mts";
import { renderLineRange } from "./suggestion-renderer.mts";

function statusTag(parts: (string | false | undefined)[]): string {
  const status = parts.filter(Boolean).join(", ");
  return status ? ` [status: ${status}]` : "";
}

function formatItem(item: ShownItem): string {
  if (item.type === "thread") {
    const location = item.path
      ? `\`${item.path}:${renderLineRange(item.startLine ?? undefined, item.line)}\``
      : "`(no location)`";
    const status = statusTag([
      item.isResolved !== undefined && (item.isResolved ? "resolved" : "unresolved"),
      item.isOutdated && "outdated",
    ]);
    const heading = `## ${renderLinkedCode(`threadId=${item.id}`, item.url)} — ${location}${status}`;
    const comments = item.comments.map((c) => {
      const author = renderAuthor(c.author, c.authorType, c.authorAssociation, c.viewerDidAuthor);
      return `#### [commentId=${c.id}](${c.url}) (${author})${statusTag([c.isMinimized && "minimized"])}\n\n${blockquote(c.body)}`;
    });
    return [heading, ...comments].join("\n\n");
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
