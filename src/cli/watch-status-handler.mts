import { EXIT } from "../exit-codes.mts";
import { getRepoInfo } from "../github/client.mts";
import { inspectWatcher } from "../state/watch-lock.mts";
import { parseCommonArgs } from "./args.mts";
import { maybePrintHelp, USAGE } from "./help.mts";
import { rejectUnknownFlags } from "./unknown-flags.mts";

/** `admin watch-status <PR>`: prints whether a live watcher holds the PR; exit 17 if so, 65 when the lock is unreadable, else 0. */
export async function handleWatchStatus(args: string[]): Promise<void> {
  const command = "admin watch-status";
  if (maybePrintHelp(args, command)) return;
  if (rejectUnknownFlags(args, command, [])) return;
  const { prNumber, global, extra } = parseCommonArgs(args);
  if (prNumber === undefined || extra.length > 0) {
    process.stderr.write(`pr-shepherd: ${command}: exactly one PR is required.\n`);
    process.stderr.write(`${USAGE[command]}\n`);
    process.exitCode = EXIT.USAGE;
    return;
  }
  if (global.format !== "text" && global.format !== "json") {
    process.stderr.write(`pr-shepherd: ${command}: --format must be "text" or "json".\n`);
    process.exitCode = EXIT.USAGE;
    return;
  }
  const repo = global.targetRepository ?? (await getRepoInfo());
  const inspection = inspectWatcher(repo, prNumber);
  const name = `${repo.owner}/${repo.name}`;
  if (inspection.state === "unreadable") {
    // `watched` is omitted: an unreadable lock proves neither answer.
    if (global.format === "json") {
      process.stdout.write(`${JSON.stringify({ repo: name, pr: prNumber, unreadable: true })}\n`);
    } else {
      process.stdout.write(
        `${name}#${prNumber}: the watcher lock exists but is unreadable or not valid, so whether a watcher is live is unknown.\n`,
      );
    }
    process.exitCode = EXIT.DATAERR;
    return;
  }
  const holder = inspection.state === "live" ? inspection.holder : undefined;
  if (global.format === "json") {
    const report = holder
      ? { repo: name, pr: prNumber, watched: true, pid: holder.pid, flags: holder.flags }
      : { repo: name, pr: prNumber, watched: false };
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } else if (holder) {
    const flags = holder.flags.length > 0 ? holder.flags.join(" ") : "none";
    process.stdout.write(
      `${name}#${prNumber} is watched by PID ${holder.pid} (flags: ${flags}).\n`,
    );
  } else {
    process.stdout.write(`${name}#${prNumber} is not watched.\n`);
  }
  if (holder) process.exitCode = EXIT.WATCHED;
}
