/** `gh pr merge` flags Shepherd sets itself, so `merge.command-args` may not pass them. */
export const SHEPHERD_OWNED_MERGE_FLAGS = [
  "--repo",
  "-R",
  "--auto",
  "--disable-auto",
  "--match-head-commit",
  "--admin",
  "--body-file",
  "-F",
  "--help",
  "-h",
];

const MERGE_STRATEGY_FLAGS = new Map([
  ["--merge", "merge"],
  ["-m", "merge"],
  ["--squash", "squash"],
  ["-s", "squash"],
  ["--rebase", "rebase"],
  ["-r", "rebase"],
]);

/** Return active merge strategies while validating compound strategy syntax. */
export function findMergeStrategies(args: string[]): string[] {
  const strategies: string[] = [];
  for (const arg of args) {
    const exact = MERGE_STRATEGY_FLAGS.get(arg);
    if (exact) {
      strategies.push(exact);
      continue;
    }

    const longAssignment = /^(--merge|--squash|--rebase)=(.*)$/.exec(arg);
    const shortAssignment = /^(-[msr])=(.*)$/.exec(arg);
    const assignment = longAssignment ?? shortAssignment;
    if (assignment) {
      if (assignment[2] !== "true" && assignment[2] !== "false") {
        throw new Error(`strategy ${arg} must use true or false`);
      }
      if (assignment[2] === "true") {
        strategies.push(MERGE_STRATEGY_FLAGS.get(assignment[1]) as string);
      }
      continue;
    }

    const shortBundle = /^-([dmrs]{2,})$/.exec(arg);
    if (shortBundle) {
      for (const flag of shortBundle[1]) {
        const strategy = MERGE_STRATEGY_FLAGS.get(`-${flag}`);
        if (strategy) strategies.push(strategy);
      }
      continue;
    }

    if (/^-[dmrs].+/.test(arg)) {
      throw new Error(
        `cannot safely parse compound short option ${arg}; use separate flags or long options`,
      );
    }
  }
  return strategies;
}
