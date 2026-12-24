import { fenceStart, stripMarkdownContainer } from "../journal/markdown-container.mts";
import { getGithubTransport } from "./transport.mts";
import type { RawSummaryPr } from "./poll-summary-raw.mts";
import type { ShepherdReport } from "../types.mts";

/**
 * First line of the hint `gh` prints on stderr for a pull request or its checks. A script that
 * saves stderr into a body file puts it in the description, and a squash merge then copies it into
 * the commit message. Keep it the same as `src/pr/gh-hint.ts` in jongleberry/supervisor.
 */
const HINT_RE = /^hint: if you need to wait for (?:the checks of )?this pull request\b/;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/** Whether a PR description carries the hint outside fenced code blocks. */
export function hasGhHint(body: string | null | undefined): boolean {
  let fence: ReturnType<typeof fenceStart> = null;
  for (const line of (body ?? "").split(/\r?\n/)) {
    if (fence) {
      // A line outside the list or quote that holds the fence ends the fence with it.
      const content = stripMarkdownContainer(line, fence.container);
      if (content !== null) {
        const close = FENCE_CLOSE_RE.exec(content)?.[1];
        if (close?.[0] === fence.marker && close.length >= fence.length) fence = null;
        continue;
      }
    }
    if (HINT_RE.test(line)) return true;
    fence = fenceStart(line);
  }
  return false;
}

/**
 * Whether the hint is work for this caller. A queued PR's commit message is already built, and a
 * login GitHub says cannot update the PR cannot edit its description.
 */
export function reportNeedsDescriptionFix(report: ShepherdReport): boolean {
  return (
    report.descriptionGhHint === true &&
    report.mergeQueue?.inQueue !== true &&
    report.viewerAuthorization?.viewerCanUpdate !== false
  );
}

/** `reportNeedsDescriptionFix` for a compact summary row. */
export function summaryNeedsDescriptionFix(raw: RawSummaryPr): boolean {
  return raw.isInMergeQueue !== true && raw.viewerCanUpdate !== false && hasGhHint(raw.body);
}

/** The step that removes the hint. Shepherd never edits the description itself. */
export function buildDescriptionFixInstruction(repo: string, pr: number): string {
  const [read, write] =
    getGithubTransport() === "rest"
      ? [
          `gh api repos/${repo}/pulls/${pr} --jq .body`,
          `gh api --method PATCH repos/${repo}/pulls/${pr} -F body=@<file>`,
        ]
      : [
          `gh pr view ${pr} -R ${repo} --json body --jq .body`,
          `gh pr edit ${pr} -R ${repo} --body-file <file>`,
        ];
  return `Remove the \`gh event listen\` hint from the PR description, because a merge can copy it into the commit message. Save the output of \`${read}\` to a file without its stderr, where \`gh\` prints this hint. Delete each \`hint: if you need to wait for …\` line outside a code fence with the indented \`gh event listen\` command and \`- \` notes that \`gh\` printed directly under it, and change nothing else. Then run \`${write}\` with that file.`;
}
