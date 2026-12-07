import {
  formatPruneResult,
  parsePruneScope,
  runSubscriptionsPrune,
} from "../commands/subscriptions-prune.mts";
import { errorToExitCode, EXIT } from "../exit-codes.mts";
import { acquirePruneLock, releasePruneLock } from "../state/prune-lock.mts";
import { getFlag } from "./args.mts";
import { maybePrintHelp, USAGE } from "./help.mts";
import { rejectUnknownFlags } from "./unknown-flags.mts";

function usageError(message: string): void {
  process.stderr.write(
    `pr-shepherd: subscriptions prune: ${message}\n${USAGE["subscriptions prune"]}\n`,
  );
  process.exitCode = EXIT.USAGE;
}

/** `subscriptions prune [owner|owner/repo]`: delete event subscriptions on merged or closed PRs. */
export async function handleSubscriptions(args: string[]): Promise<void> {
  if (args[0] !== "prune") {
    process.stderr.write(`Unknown subscriptions command: ${args[0] ?? "(none)"}\n`);
    process.stderr.write(`${USAGE["subscriptions prune"]}\n`);
    process.exitCode = EXIT.USAGE;
    return;
  }
  const rest = args.slice(1);
  if (maybePrintHelp(rest, "subscriptions prune")) return;
  if (rejectUnknownFlags(rest, "subscriptions prune", [])) return;
  if (rest.at(-1) === "--format") return usageError("--format requires a value.");
  const format = getFlag(rest, "--format") ?? "text";
  if (format !== "text" && format !== "json") {
    return usageError(`--format must be "text" or "json".`);
  }
  const flagValues = new Set(
    ["--format"].flatMap((flag) => {
      const index = rest.indexOf(flag);
      return index === -1 ? [] : [index + 1];
    }),
  );
  const positionals = rest.filter((arg, index) => !arg.startsWith("-") && !flagValues.has(index));
  if (positionals.length > 1) return usageError("expected at most one owner or owner/repo.");
  const given = positionals[0];
  const scope = given === undefined ? undefined : parsePruneScope(given);
  if (given !== undefined && scope === undefined) {
    return usageError(`"${given}" is not an owner or owner/repo.`);
  }
  const lock = acquirePruneLock();
  if (!lock.acquired) {
    const { pid } = lock.holder;
    process.stdout.write(
      format === "json"
        ? `${JSON.stringify({ busy: true, pid })}\n`
        : `another subscriptions prune is running (pid ${pid})\n`,
    );
    process.exitCode = EXIT.TEMPFAIL;
    return;
  }
  try {
    const result = await runSubscriptionsPrune(scope);
    process.stdout.write(
      format === "json" ? `${JSON.stringify(result)}\n` : `${formatPruneResult(result)}\n`,
    );
  } catch (error) {
    process.stderr.write(`pr-shepherd: subscriptions prune: ${String(error)}\n`);
    process.exitCode = errorToExitCode(error);
  } finally {
    releasePruneLock();
  }
}
