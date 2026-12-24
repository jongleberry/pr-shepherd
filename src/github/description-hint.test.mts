import { describe, expect, it } from "vitest";
import { makeRawPr } from "../../test-helpers/github/batch-fixtures.mts";
import type { ShepherdReport } from "../types.mts";
import { parseRawPr } from "./batch-parsers.mts";
import type { RawPr } from "./batch-raw-types.mts";
import type { RawSummaryPr } from "./poll-summary-raw.mts";
import {
  buildDescriptionFixInstruction,
  hasGhHint,
  reportNeedsDescriptionFix,
  summaryNeedsDescriptionFix,
} from "./description-hint.mts";
import { runWithGithubTransport } from "./transport.mts";

const HINT = [
  "hint: if you need to wait for this pull request to be reviewed, merged, or closed before continuing, use this instead of polling:",
  "    gh event listen --resource https://github.com/owner/repo/pull/42 --event com.github.pull_request.review.submitted.v1",
  "  - It prints the first event as a JSON line on stdout and exits; run it again to wait for the next one.",
].join("\n");
const CHECKS_HINT = HINT.replace("this pull request to be", "the checks of this pull request to");

describe("hasGhHint", () => {
  it.each([
    ["first line", `${HINT}\n\n## Summary\n\nText`],
    ["middle", `## Summary\n\n${HINT}\n\nText`],
    ["end", `## Summary\n\nText\n\n${HINT}`],
    ["CRLF lines", `## Summary\r\n\r\n${HINT.replaceAll("\n", "\r\n")}\r\n`],
    ["checks variant", CHECKS_HINT],
    ["after a line that starts with inline code", `\`\`\`gh pr view\`\`\` prints this:\n\n${HINT}`],
    ["after a fence on a list line", `- \`\`\`\n  code\n  \`\`\`\n\n${HINT}`],
    ["after a list that never closes its fence", `- \`\`\`\n  code\n${HINT}`],
    ["after a closed fence", `\`\`\`text\ncode\n\`\`\`\n${HINT}`],
  ])("finds the hint: %s", (_name, body) => {
    expect(hasGhHint(body)).toBe(true);
  });

  it.each([
    ["backtick fence", `Quoted:\n\n\`\`\`text\n${HINT}\n\`\`\`\n`],
    ["tilde fence", `~~~\n${HINT}\n~~~`],
    ["longer fence around a shorter one", `\`\`\`\`md\n\`\`\`\n${HINT}\n\`\`\`\n\`\`\`\``],
    ["inline quote", `The line \`${HINT.split("\n")[0]}\` leaked.`],
    ["no hint", "## Summary\n\nhint: use the new flag"],
    ["empty", ""],
    ["null", null],
    ["not read", undefined],
  ])("ignores: %s", (_name, body) => {
    expect(hasGhHint(body)).toBe(false);
  });
});

describe("parseRawPr", () => {
  const parse = (body: string) =>
    parseRawPr(makeRawPr({ body }) as unknown as RawPr, [], [], [], [], [], []);

  it("flags the hint and omits the flag without one", () => {
    expect(parse(HINT).descriptionGhHint).toBe(true);
    expect(parse("## Summary")).not.toHaveProperty("descriptionGhHint");
  });
});

describe("who has to fix it", () => {
  const report = (overrides: object) =>
    ({ descriptionGhHint: true, ...overrides }) as unknown as ShepherdReport;
  const raw = (overrides: object) => ({ body: HINT, ...overrides }) as unknown as RawSummaryPr;

  it("asks when the login can edit, or when REST cannot tell", () => {
    expect(reportNeedsDescriptionFix(report({}))).toBe(true);
    expect(
      reportNeedsDescriptionFix(report({ viewerAuthorization: { viewerCanUpdate: true } })),
    ).toBe(true);
    expect(summaryNeedsDescriptionFix(raw({}))).toBe(true);
    expect(summaryNeedsDescriptionFix(raw({ viewerCanUpdate: true }))).toBe(true);
  });

  it("does not ask while the PR is queued, when the login cannot edit, or without a hint", () => {
    expect(reportNeedsDescriptionFix(report({ mergeQueue: { inQueue: true } }))).toBe(false);
    expect(
      reportNeedsDescriptionFix(report({ viewerAuthorization: { viewerCanUpdate: false } })),
    ).toBe(false);
    expect(reportNeedsDescriptionFix(report({ descriptionGhHint: undefined }))).toBe(false);
    expect(summaryNeedsDescriptionFix(raw({ isInMergeQueue: true }))).toBe(false);
    expect(summaryNeedsDescriptionFix(raw({ viewerCanUpdate: false }))).toBe(false);
    expect(summaryNeedsDescriptionFix(raw({ body: "Text" }))).toBe(false);
  });
});

describe("buildDescriptionFixInstruction", () => {
  it("prints commands for the selected transport", async () => {
    const graphql = await runWithGithubTransport("graphql", async () =>
      buildDescriptionFixInstruction("owner/repo", 42),
    );
    expect(graphql).toContain("`gh pr view 42 -R owner/repo --json body --jq .body`");
    expect(graphql).toContain("`gh pr edit 42 -R owner/repo --body-file <file>`");
    const rest = await runWithGithubTransport("rest", async () =>
      buildDescriptionFixInstruction("owner/repo", 42),
    );
    expect(rest).toContain("`gh api repos/owner/repo/pulls/42 --jq .body`");
    expect(rest).toContain("`gh api --method PATCH repos/owner/repo/pulls/42 -F body=@<file>`");
    expect(rest).not.toContain("gh pr ");
  });
});
