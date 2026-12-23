import type { IterateResult } from "../types.mts";
import { inlineCode } from "../util/markdown.mts";
import { buildQuotaAwareContinuation } from "../quota-warning.mts";
import { renderShellCommand } from "./runner.mts";
import { tickWaitSteps } from "../commands/tick-instructions.mts";
import { withShowStep } from "../commands/iterate/show-step.mts";

/** The UTC time `seconds` from now, rounded up to a whole second, e.g. `2026-12-05T22:50:12Z`. */
function rerunAt(seconds: number): string {
  const atMs = Math.ceil((Date.now() + seconds * 1000) / 1000) * 1000;
  return new Date(atMs).toISOString().replace(/\.\d{3}Z$/, "Z");
}

type SimpleResult = Exclude<IterateResult, { action: "triage" }>;

export function buildSimpleIterateInstructions(result: SimpleResult): string[] {
  const steps = buildActionSteps(result);
  // `cancel` prints no `## Instructions`.
  return result.action === "cancel" ? steps : withShowStep(result, steps);
}

function buildActionSteps(result: SimpleResult): string[] {
  switch (result.action) {
    case "ready": {
      if (result.nextCheck) {
        return [
          `PR #${result.pr} is ready. Ready-delay has ${result.remainingSeconds}s left. Do not invent unrelated work.`,
          ...tickWaitSteps(result.nextCheck),
        ];
      }
      const lead = `PR #${result.pr} is ready. Ready-delay has ${result.remainingSeconds}s left.`;
      const warning = result.quotaWarning;
      if (!warning) {
        return [
          `${lead} Rerun this command at ${inlineCode(rerunAt(result.remainingSeconds))}, when the timer elapses. Do not invent unrelated work.`,
        ];
      }
      // One rerun time: the later of the countdown and the quota cadence.
      const rerunSeconds = Math.max(result.remainingSeconds, warning.pollIntervalMinutes * 60);
      return [
        buildQuotaAwareContinuation(
          warning,
          `${lead} Rerun this command at ${inlineCode(rerunAt(rerunSeconds))} (in ${rerunSeconds}s), once both the ready-delay and the quota cadence below allow it. Do not invent unrelated work.`,
        ),
      ];
    }
    case "wait":
      if (result.nextCheck) {
        return ["Non-terminal — no action needed this tick.", ...tickWaitSteps(result.nextCheck)];
      }
      if (result.quotaWarning) {
        return [
          buildQuotaAwareContinuation(
            result.quotaWarning,
            "Non-terminal — no action needed this tick.",
          ),
        ];
      }
      return [
        "Non-terminal — no action needed this tick. Iterate immediately with the same options to continue.",
      ];
    case "mark_ready":
      if (result.quotaWarning) {
        return [
          buildQuotaAwareContinuation(
            result.quotaWarning,
            "The CLI marked the PR ready for review.",
          ),
        ];
      }
      return [
        "The CLI marked the PR ready for review. Iterate immediately with the same options to continue.",
      ];
    case "merge": {
      // The commands are inline, so no separate `## Merge command` section repeats them.
      const command = inlineCode(renderShellCommand(result.merge.command.argv));
      if (result.merge.mode === "rest" && result.nextCheck)
        return [
          `Run the REST merge command exactly as printed: ${command}. \`enqueued\` is not merged.`,
          ...tickWaitSteps(result.nextCheck),
          "If your other run has these flags, add this PR there.",
        ];
      if (result.merge.mode === "rest")
        return [
          `Run the REST merge command exactly as printed: ${command}. If its status is \`pending\`, rerun that same command at the configured polling cadence to resume the recorded request; \`enqueued\` is not merged.`,
          "Rerun with the same options until GitHub confirms the PR merged or needs work. If your other run has these flags, add this PR there.",
        ];
      const instructions: string[] = [];
      if (result.removedQueueChecks) {
        instructions.push(
          "GitHub removed this PR from the merge queue because the checks under `## Failed queue checks` failed on its queue commit. That commit was built on the current base tip, so no branch update is needed or possible: the command below rebuilds the same queue commit. Report the failed job (name, run, and the cause shown) to the user when you requeue.",
        );
      }
      const stale = result.merge.ghCacheStaleRateLimit;
      if (stale) {
        instructions.push(
          `gh's HTTP cache holds a stale GraphQL rate-limit response that makes \`gh pr merge\` fail until ${stale.expiresAt}, although the live quota is healthy. Delete it with ${inlineCode(renderShellCommand(["rm", ...stale.paths]))}, then run the merge command below.`,
        );
      }
      instructions.push(
        `Run the ${result.merge.mode === "queue" ? "merge queue" : "auto-merge"} command exactly as printed: ${command}.`,
      );
      if (result.merge.mode === "queue" && result.merge.queueApiFallbackCommand) {
        instructions.push(
          `If gh says auto-merge is disabled instead of adding the PR to the queue, run the queue API fallback: ${inlineCode(renderShellCommand(result.merge.queueApiFallbackCommand.argv))}.`,
        );
      } else if (result.merge.fallbackCommand) {
        instructions.push(
          `Only if GitHub reports that auto-merge is unavailable, run the plain merge fallback: ${inlineCode(renderShellCommand(result.merge.fallbackCommand.argv))}.`,
        );
      }
      if (result.merge.restFallbackCommand) {
        instructions.push(
          `If \`gh\` reports a GraphQL rate limit, run: ${inlineCode(renderShellCommand(result.merge.restFallbackCommand.argv))}.`,
        );
      }
      if (result.quotaWarning) {
        instructions.push(
          buildQuotaAwareContinuation(result.quotaWarning, "After running the merge command."),
          "If your other run has these flags, add this PR there.",
        );
      } else {
        instructions.push(
          "Rerun with the same options until it merges or needs work. If your other run has these flags, add this PR there.",
        );
      }
      return instructions;
    }
    case "cancel":
      // `[CANCEL]` needs no steps: stopping, then continuing the original request, is the skill's
      // invariant recurrence rule, and nothing remains to run for this PR.
      return [];
    case "escalate": {
      const pending = result.escalate.pendingReviewCommands;
      if (!pending)
        return [
          "Stop — human direction is required before automated polling can resume. Report the evidence above and the decision the human must make; do not attempt a fix, rerun, requeue, branch update, or merge for this PR.",
        ];
      return [
        "Stop polling. Ask the user whether to run the pending review commands shown above.",
        "If yes, set any `$CHANGE_MESSAGE` to a one-sentence disposition, run every pending command from the pushed PR head, then rerun Shepherd with the same options.",
      ];
    }
  }
}

export function numberInstructions(instructions: string[]): string {
  return instructions.map((instruction, i) => `${i + 1}. ${instruction}`).join("\n");
}
