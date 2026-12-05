import { describe, expect, it } from "vitest";
import { fixture, variant } from "../../../test-helpers/standard-rule-variants.mts";
import type { ClassifyItem, ClassifyItemKind } from "../types.mts";
import { STANDARD_RULES } from "./index.mts";

const walkthrough = STANDARD_RULES["coderabbit-walkthrough"]!;
const devin = STANDARD_RULES["devin-no-issues"]!;

const item = (author: string, body: string, kind: ClassifyItemKind = "pr-comment"): ClassifyItem =>
  ({
    kind,
    id: "id",
    ...(kind === "review-thread-reply" && { threadId: "thread-id" }),
    author,
    authorType: "Bot",
    body,
  }) as ClassifyItem;

describe("coderabbit-walkthrough", () => {
  const summary = fixture("coderabbit-walkthrough-security-review");

  it("hides the whole summary comment, whatever sections it holds or gains", () => {
    const moderate = variant(summary.body, "Minimal</strong>", "Moderate</strong>");
    const appended = `${summary.body}\n\n## Potential bug\n\nThis line dereferences \`user\` first.`;
    const crlf = summary.body.replaceAll("\n", "\r\n");
    for (const body of [summary.body, moderate, appended, crlf]) {
      expect(walkthrough(item("coderabbitai", body))).toEqual({
        autoResolve: true,
        suppress: true,
        reason: "CodeRabbit walkthrough summary comment",
      });
    }
  });

  it("leaves a summary comment that holds only a notice to coderabbit-notices", () => {
    const notice = fixture("coderabbit-rate-limit");
    expect(walkthrough(item("coderabbitai", notice.body))).toBeNull();
    expect(STANDARD_RULES["coderabbit-notices"]!(item("coderabbitai", notice.body))).not.toBeNull();
  });

  it("hides a summary comment whose notice gained a finding", () => {
    const notice = fixture("coderabbit-rate-limit");
    const body = `${notice.body}\n\nI found a bug in the authorization check.`;
    expect(walkthrough(item("coderabbitai", body))?.suppress).toBe(true);
  });

  it("ignores comments without the summary marker first, and other kinds", () => {
    const unmarked = summary.body.replace(
      "<!-- This is an auto-generated comment: summarize by coderabbit.ai -->",
      "",
    );
    const quoted = `Please read this:\n\n${summary.body}`;
    expect(walkthrough(item("coderabbitai", unmarked))).toBeNull();
    expect(walkthrough(item("coderabbitai", quoted))).toBeNull();
    for (const kind of ["review-summary", "review-thread", "review-thread-reply"] as const) {
      expect(walkthrough(item("coderabbitai", summary.body, kind))).toBeNull();
    }
  });
});

describe("devin-no-issues", () => {
  const report = fixture("devin-no-issues-review");

  it("matches the report as a review or a conversation comment, with or without the summary marker", () => {
    const unmarked = variant(report.body, "\n\n<!-- devin-review-summary -->", "");
    for (const body of [report.body, unmarked, report.body.replaceAll("\n", "\r\n")]) {
      for (const kind of ["review-summary", "pr-comment"] as const) {
        expect(devin(item("devin-ai-integration", body, kind))?.suppress).toBe(true);
      }
    }
  });

  it("keeps a changed heading, sentence, or link visible", () => {
    for (const body of [
      variant(report.body, "No Issues Found", "1 Issue Found"),
      variant(report.body, "found no bugs or issues", "found one bug"),
      variant(report.body, "https://app.devin.ai/review/", "https://example.com/review/"),
      `${report.body}\n\nOne more thing: the retry loop never ends.`,
    ]) {
      expect(devin(item("devin-ai-integration", body, "review-summary"))).toBeNull();
    }
  });
});
