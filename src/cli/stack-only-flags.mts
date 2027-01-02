import { EXIT } from "../exit-codes.mts";

/** Merge scopes that only `pr-shepherd stack` accepts. */
const STACK_ONLY_FLAGS: ReadonlySet<string> = new Set(["--merge-ready", "--merge-through"]);

export function isStackOnlyFlag(arg: string): boolean {
  return STACK_ONLY_FLAGS.has(arg.split("=", 1)[0]!);
}

/** Prints a usage error and returns true when `args` holds a flag that needs `stack`. */
export function rejectStackOnlyFlags(args: string[]): boolean {
  const found = args.find(isStackOnlyFlag);
  if (found === undefined) return false;
  process.stderr.write(
    `pr-shepherd: ${found.split("=", 1)[0]} works only with "pr-shepherd stack". For separate PRs, use --merge.\n`,
  );
  process.exitCode = EXIT.USAGE;
  return true;
}
