import { renderRelatedJobLines } from "./related-jobs-format.mts";
import { renderPendingDeploymentLines } from "./pending-deployments-format.mts";
import { renderWorkflowElsewhereLines } from "./workflow-elsewhere-format.mts";
import { blockquote } from "./list-formatters.mts";
import { renderCheckAnnotation } from "./triage-formatter-extra.mts";
import type { AgentCheck } from "../types.mts";

function indentBlockquote(body: string, indent: string): string {
  return blockquote(body)
    .split("\n")
    .map((line) => `${indent}${line}`)
    .join("\n");
}

/** One bullet per failing check: run, job, conclusion, log excerpt and the rest of its evidence. */
export function renderFailingCheckBullets(failingChecks: AgentCheck[]): string {
  // Multiple failing CheckRuns (matrix jobs, etc.) can share one runId; the rerun command is
  // identical for all of them, so print it once — after the first bullet for that runId —
  // instead of repeating the same shell command on every row.
  const seenRerunRunIds = new Set<string>();
  const bullets = failingChecks.map((ch) => {
    const workflowPrefix = ch.workflowName ? `${ch.workflowName} › ` : "";
    const jobLabel = ch.jobName ? ch.jobName : ch.name;
    const locator = ch.runId
      ? `\`${ch.runId}\``
      : ch.detailsUrl
        ? `external \`${ch.detailsUrl}\``
        : "(no runId)";
    const conclusionTag =
      ch.status !== undefined
        ? ` [status: ${ch.status}, suite: ${ch.suiteStatus}]`
        : ch.conclusion !== null
          ? ` [conclusion: ${ch.conclusion}]`
          : "";
    const attemptTag = ch.runAttempt !== undefined ? ` [attempt: ${ch.runAttempt}]` : "";
    const blockerTag = ch.releasedBlocker ? ` [blocker released: ${ch.releasedBlocker}]` : "";
    const scopeTag = ch.scope
      ? ` [scope: ${ch.scope}${ch.commitOid ? `, commit: ${ch.commitOid}` : ""}]`
      : "";
    const lines = [
      `- ${locator} — \`${workflowPrefix}${jobLabel}\`${conclusionTag}${attemptTag}${blockerTag}${scopeTag}`,
    ];
    if (ch.workflowPath) lines.push(`  workflow file: \`${ch.workflowPath}\``);
    if (ch.conclusion !== "CANCELLED") {
      if (ch.failedStep) lines.push(`  > ${ch.failedStep}`);
      if (ch.summary) lines.push(`  > ${ch.summary}`);
      if (ch.logExcerpt) lines.push(indentBlockquote(ch.logExcerpt, "  "));
      lines.push(...renderRelatedJobLines(ch.relatedJobs));
    }
    lines.push(...renderPendingDeploymentLines(ch.pendingDeployments));
    lines.push(...renderWorkflowElsewhereLines(ch));
    if (ch.rerunCommand && ch.runId && !seenRerunRunIds.has(ch.runId)) {
      seenRerunRunIds.add(ch.runId);
      lines.push(`  rerun: \`${ch.rerunCommand}\``);
    }
    return lines.join("\n");
  });
  return bullets.join("\n\n");
}

/** The `## Check annotations` section for checks with unseen annotations; empty when none. */
export function renderCheckAnnotationSections(checks: AgentCheck[]): string[] {
  const annotated = checks
    .map((ch) => ({
      ch,
      rendered: (ch.annotations ?? [])
        .map((a) => renderCheckAnnotation(a, ch.logExcerpt))
        .filter((s): s is string => s !== null),
    }))
    .filter(({ rendered }) => rendered.length > 0);
  if (annotated.length === 0) return [];
  const sections = ["## Check annotations"];
  for (const { ch, rendered } of annotated) {
    const workflowPrefix = ch.workflowName ? `${ch.workflowName} › ` : "";
    const jobLabel = ch.jobName ? ch.jobName : ch.name;
    const locator = ch.runId
      ? `\`${ch.runId}\``
      : ch.detailsUrl
        ? `external \`${ch.detailsUrl}\``
        : "(no runId)";
    sections.push(`### ${locator} — \`${workflowPrefix}${jobLabel}\``);
    sections.push(rendered.join("\n\n"));
  }
  return sections;
}
