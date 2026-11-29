import { loadConfig } from "../../config/load.mts";

/** The `iterate.branch-update` setting: how a branch is brought up to date with its base. */
export type BranchUpdateMethod = "rebase" | "merge";

/** The configured method for a PR outside a native stack. */
export function configuredBranchUpdate(): BranchUpdateMethod {
  return loadConfig().iterate["branch-update"];
}

/** Appended to every update step, so an agent never pulls an unrelated branch into the PR. */
const NEVER_MERGE_OTHER = "Never merge any other branch into the PR.";

/** The update itself, as an imperative sentence without its closing period. */
export function updateFromBase(
  method: BranchUpdateMethod,
  head = "the branch",
  baseBranch?: string,
): string {
  const base = baseBranch === undefined ? "the base branch" : `\`${baseBranch}\``;
  return method === "rebase" ? `Rebase ${head} onto ${base}` : `Merge ${base} into ${head}`;
}

/** The conflict-resolution step for a PR outside a native stack. */
export function resolveConflictsStep(method: BranchUpdateMethod): string {
  return `${updateFromBase(method)} and resolve each conflict keeping both sides' changes unless they contradict. ${NEVER_MERGE_OTHER}`;
}

/** The update of a PR head from the latest base, as a lowercase clause. */
export function updateHeadFromLatestBase(method: BranchUpdateMethod): string {
  return method === "rebase"
    ? "rebase the PR head onto the latest base"
    : "merge the latest base into the PR head";
}

/** The update and push clause for a PR head after a merge-queue removal. */
export function updateAndPushClause(method: BranchUpdateMethod): string {
  return `${updateHeadFromLatestBase(method)} and push it${method === "rebase" ? " with `--force-with-lease`" : ""}`;
}

export { NEVER_MERGE_OTHER };

/** How to push the PR head after the update. */
export function pushHeadClause(method: BranchUpdateMethod): string {
  return method === "rebase"
    ? "push to the PR head branch with `--force-with-lease`"
    : "push to the PR head branch with a normal push";
}

/** The push after a merge-queue ejection: a rebased head needs a lease, a head only a fix changed does not. */
export function ejectionPushHeadClause(method: BranchUpdateMethod): string {
  return method === "rebase"
    ? "push to the PR head branch (`--force-with-lease` if you rebased it, a normal push if only a fix changed it)"
    : pushHeadClause(method);
}
