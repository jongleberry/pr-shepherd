import { EXIT } from "../exit-codes.mts";
import { parsePrNumber } from "./args.mts";
import { validateDefaultArgs } from "./validate-default-args.mts";
import { USAGE } from "./help.mts";
import { isRemovedFlag, rejectRemovedFlags } from "./removed-flags.mts";
import { isStackOnlyFlag, rejectStackOnlyFlags } from "./stack-only-flags.mts";

export const DEFAULT_POLL_FLAGS_WITH_VALUES = new Set([
  "--transport",
  "--format",
  "--ready-delay",
  "--stall-timeout",
  "--instructions",
  "--layers",
  "--interval",
  "--timeout",
  "--debounce",
]);

export const DEFAULT_POLL_BOOLEAN_FLAGS = new Set([
  "--verbose",
  "--no-auto-mark-ready",
  "--quiet-status",
  "--no-quiet-status",
  "--until-terminal",
  "--merge",
]);

export function isDefaultPollInvocation(subcommand: string | undefined): boolean {
  if (subcommand === "--help" || subcommand === "-h") return false;
  return (
    subcommand === undefined || parsePrNumber(subcommand) !== null || isDefaultPollFlag(subcommand)
  );
}

export function validateDefaultPollArgs(args: string[]): boolean {
  if (rejectRemovedFlags(args) || rejectStackOnlyFlags(args)) return false;
  return validateDefaultArgs(
    args,
    DEFAULT_POLL_FLAGS_WITH_VALUES,
    DEFAULT_POLL_BOOLEAN_FLAGS,
    writeDefaultUsageError,
  );
}

function isDefaultPollFlag(arg: string): boolean {
  const name = arg.split("=", 1)[0]!;
  // Removed and stack-only flags route here so their usage error names the fix.
  return (
    DEFAULT_POLL_FLAGS_WITH_VALUES.has(name) ||
    DEFAULT_POLL_BOOLEAN_FLAGS.has(arg) ||
    isRemovedFlag(arg) ||
    isStackOnlyFlag(arg)
  );
}

function writeDefaultUsageError(arg: string): void {
  process.stderr.write(`Unknown subcommand: ${arg}\n`);
  process.stderr.write(`${USAGE.top}\n`);
  process.exitCode = EXIT.USAGE;
}
