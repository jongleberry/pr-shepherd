import type { ClassifiedCheck } from "../types.mts";

/**
 * Seconds after a head reaches GitHub during which a PR with no Actions verdict cannot be READY.
 * Apps and Actions register their checks a few seconds after the push, and GitHub reports
 * `CLEAN` until they do. A constant, not a config key: it is internal tuning with a safe value,
 * and a repository with no CI still finishes once the window passes.
 */
const CHECK_SETTLE_SECONDS = 60;

/**
 * The window when every Actions check on the head was skipped. The repository does use Actions,
 * and another event (a description edit) can start skipped runs before the push's own runs
 * exist: GitHub has taken almost two minutes to create those (#1037).
 */
const SKIPPED_ACTIONS_SETTLE_SECONDS = 180;

const VERDICT_CATEGORIES: ReadonlySet<string> = new Set(["passed", "failing", "in_progress"]);

/**
 * True while a head with no Actions verdict is younger than its settle window. Third-party checks
 * and commit statuses (no workflow event) do not count: they can pass before Actions creates the
 * push's runs. `headFreshAtUnix` is when the head last reached GitHub; without it the head is
 * treated as settled, so an unknown age never holds a PR back. A running Actions suite on a head
 * with no relevant check already holds READY without this window.
 */
export function headStillSettling(input: {
  checks: readonly ClassifiedCheck[];
  actionsWorkflowInProgress: boolean;
  headFreshAtUnix?: number | undefined;
  nowUnix: number;
}): boolean {
  if (input.headFreshAtUnix === undefined) return false;
  const reported = input.checks.filter((check) => VERDICT_CATEGORIES.has(check.category));
  if (reported.length === 0 && input.actionsWorkflowInProgress) return false;
  if (reported.some(isActionsCheck)) return false;
  const actionsSkipped = input.checks.some(
    (check) => check.category === "skipped" && isActionsCheck(check),
  );
  const window = actionsSkipped ? SKIPPED_ACTIONS_SETTLE_SECONDS : CHECK_SETTLE_SECONDS;
  return input.nowUnix - input.headFreshAtUnix < window;
}

/** Only a check from a workflow run carries the event that started it. */
function isActionsCheck(check: ClassifiedCheck): boolean {
  return check.event !== null;
}
