/** Identify failing checks covered by another run on the same commit and event. */

import type { CheckRun, ClassifiedCheck } from "../types.mts";

/** Prefer the stable workflow ID; retain the name fallback for the older-run rule. */
function workflowKeyOf(check: CheckRun): string | undefined {
  if (check.workflowId) return `id:${check.workflowId}`;
  return check.workflowName ? `name:${check.workflowName}` : undefined;
}

function groupKeyOf(check: CheckRun): string | undefined {
  const workflow = workflowKeyOf(check);
  if (workflow === undefined) return undefined;
  return JSON.stringify([workflow, check.event, check.scope ?? null, check.commitOid ?? null]);
}

function numericRunId(check: CheckRun): number | undefined {
  if (check.runId === null || !/^[1-9]\d*$/.test(check.runId)) return undefined;
  const id = Number(check.runId);
  return Number.isSafeInteger(id) ? id : undefined;
}

function validTimes(check: CheckRun, requireOrdered = true): boolean {
  const { startedAtUnix: start, completedAtUnix: completion } = check;
  return (
    typeof start === "number" &&
    Number.isFinite(start) &&
    start > 0 &&
    typeof completion === "number" &&
    Number.isFinite(completion) &&
    completion > 0 &&
    (!requireOrdered || completion >= start)
  );
}

/**
 * A later-created run supersedes an older cancellation as before. GitHub can start
 * check jobs out of run-ID order, so a lower-ID run can also cover a cancellation
 * when its matching successful job actually started and completed later. Cancelled
 * wrappers can report completion before start; compare both observed boundaries
 * without treating that reversed interval as a successful execution.
 *
 * The lower-ID form never covers a required context: GitHub's required gate reads the
 * latest (highest-ID) run, so that cancellation still fails it (github/gh-stack#466).
 * Neither does a finished newer run that lacks the context, for the same reason.
 *
 * On the PR head, `isFailureReplaced` applies first, to every failing conclusion including
 * `CANCELLED` and to required contexts. It is the only evidence for a check that is not `CANCELLED`.
 */
export function buildSupersededIndices(
  checks: ClassifiedCheck[],
  requiredContexts: readonly string[] = [],
): Set<number> {
  const required = new Set(requiredContexts.map((context) => context.trim()));
  const maxRunIdByGroup = new Map<string, number>();
  const runIds = checks.map(numericRunId);
  checks.forEach((check, index) => {
    const group = groupKeyOf(check);
    const runId = runIds[index];
    if (group === undefined || runId === undefined) return;
    const previous = maxRunIdByGroup.get(group);
    if (previous === undefined || runId > previous) maxRunIdByGroup.set(group, runId);
  });

  const superseded = new Set<number>();
  checks.forEach((failed, index) => {
    if (failed.category !== "failing") return;
    const group = groupKeyOf(failed);
    const runId = runIds[index];
    if (group === undefined || runId === undefined) return;
    // Merge-queue failures stay: recovery after an ejection reads them as its evidence.
    if (failed.scope !== "merge_group" && isFailureReplaced(checks, runIds, failed, group, runId)) {
      superseded.add(index);
      return;
    }
    if (failed.conclusion !== "CANCELLED") return;
    const isRequired = required.has(failed.name.trim());
    if (maxRunIdByGroup.get(group)! > runId) {
      // Once the newer run has finished, it covers a required context only with that same context.
      if (!isRequired || hasNewerSameName(checks, runIds, failed, group, runId))
        superseded.add(index);
      return;
    }

    if (
      isRequired ||
      failed.status !== "COMPLETED" ||
      !failed.workflowId ||
      failed.event === null ||
      !validTimes(failed, false)
    )
      return;
    const covered = checks.some((success, candidateIndex) => {
      const candidateRunId = runIds[candidateIndex];
      return (
        candidateRunId !== undefined &&
        candidateRunId < runId &&
        success.status === "COMPLETED" &&
        success.conclusion === "SUCCESS" &&
        success.workflowId === failed.workflowId &&
        success.event === failed.event &&
        success.scope === failed.scope &&
        success.commitOid === failed.commitOid &&
        success.name === failed.name &&
        validTimes(success) &&
        success.startedAtUnix! > failed.startedAtUnix! &&
        success.completedAtUnix! > failed.completedAtUnix!
      );
    });
    if (covered) superseded.add(index);
  });
  return superseded;
}

/**
 * Whether a newer run of the same workflow replaces a failing check, whatever its conclusion:
 * - the newer run has the same check with a verdict of its own, or still running. A skipped,
 *   ignored or cancelled one says nothing about the failure, so it does not count.
 * - or the failing check's own run was cancelled and the newer run is still going. GitHub creates
 *   the check of a job with `needs` only once those jobs finish, so an `if: always()` gate is
 *   absent until then. The running check keeps the PR waiting; if the newer run ends without the
 *   gate, the failure counts again.
 */
function isFailureReplaced(
  checks: ClassifiedCheck[],
  runIds: (number | undefined)[],
  failed: ClassifiedCheck,
  group: string,
  runId: number,
): boolean {
  const name = failed.name.trim();
  const newer = checks.filter(
    (check, index) =>
      runIds[index] !== undefined && runIds[index] > runId && groupKeyOf(check) === group,
  );
  const hasVerdict = newer.some(
    (check) =>
      check.name.trim() === name &&
      check.conclusion !== "CANCELLED" &&
      ["passed", "failing", "in_progress"].includes(check.category),
  );
  if (hasVerdict) return true;
  return (
    newer.some((check) => check.category === "in_progress") &&
    checks.some(
      (check, index) =>
        check.conclusion === "CANCELLED" && runIds[index] === runId && groupKeyOf(check) === group,
    )
  );
}

function hasNewerSameName(
  checks: CheckRun[],
  runIds: (number | undefined)[],
  cancelled: CheckRun,
  group: string,
  runId: number,
): boolean {
  return checks.some(
    (check, index) =>
      runIds[index] !== undefined &&
      runIds[index] > runId &&
      check.name.trim() === cancelled.name.trim() &&
      groupKeyOf(check) === group,
  );
}
