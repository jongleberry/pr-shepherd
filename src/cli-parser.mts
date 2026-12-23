/* eslint-disable max-lines */
/** CLI argument parsing and subcommand dispatch for pr-shepherd. See --help for usage. */

import { readFileSync } from "node:fs";

import {
  EXIT,
  ShepherdError,
  applyReviewResultToExitCode,
  errorToExitCode,
} from "./exit-codes.mts";
import { loadConfig } from "./config/load.mts";
import { runResolveMutate } from "./commands/resolve.mts";
import { runLogFile } from "./commands/log-file.mts";
import { handleClean } from "./cli/clean-handler.mts";
import { handleSubscriptions } from "./cli/subscriptions-handler.mts";
import { parseCommonArgs, getFlag, hasFlag, parseList } from "./cli/args.mts";
import { rejectUnknownFlags } from "./cli/unknown-flags.mts";
import { isDefaultPollInvocation, validateDefaultPollArgs } from "./cli/default-poll.mts";
import { USAGE, helpKeyForArgs, maybePrintHelp } from "./cli/help.mts";
import { formatMutateResult } from "./cli/formatters.mts";
import { handleSuggest, handleIterate, handleMarkFilesAsViewed } from "./cli/handlers.mts";
import { handleJournal } from "./cli/journal-handler.mts";
import { handleJournalExtract } from "./cli/journal-extract-handler.mts";
import { handlePlaybook } from "./cli/playbook-handler.mts";
import { handlePoll, handleStack } from "./cli/poll-handler.mts";
import {
  warnPrrcThreadIds,
  validateRequireSha,
  rejectPrrcMinimizeIds,
  rejectStrayArguments,
} from "./cli/resolve-validators.mts";
import { handleShow } from "./cli/show-handler.mts";
import { handleWatchStatus } from "./cli/watch-status-handler.mts";
import { handleCheckBlocker } from "./cli/check-blocker-handler.mts";
import { handleQueueRemoval } from "./cli/queue-removal-handler.mts";
import { setupLog } from "./log/setup.mts";
import { migrateStateCasing } from "./state/repo-casing.mts";
import { handleApplyMerge } from "./cli/apply-merge-handler.mts";
import { getLocalHeadSha } from "./commands/suggestion-patch-git.mts";
import { extractTransportArgs } from "./cli/transport-args.mts";
import { parseGithubTransport } from "./github/transport-mode.mts";
import { runWithAuthScope } from "./github/auth-target.mts";
import { loadGithubApps } from "./github/github-app-config.mts";
import { runWithGithubTransport } from "./github/transport.mts";

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------

export async function main(argv: string[]): Promise<void> {
  const extracted = extractTransportArgs(argv.slice(2));
  const dispatched = [...argv.slice(0, 2), ...extracted.args];
  // Help and version retain their I/O-free short circuit, even with invalid flags.
  if (
    extracted.args.some((arg) => arg === "--help" || arg === "-h") ||
    extracted.args[0] === "--version" ||
    extracted.args[0] === "-v" ||
    extracted.args[0] === "playbook" ||
    (extracted.args[0] === "admin" && extracted.args[1] === "log-file") ||
    (extracted.args[0] === "admin" && extracted.args[1] === "watch-status") ||
    (extracted.args[0] === "journal" && extracted.args[1] === "extract")
  ) {
    return dispatch(dispatched);
  }
  let mode;
  try {
    mode =
      extracted.transport === undefined ? undefined : parseGithubTransport(extracted.transport);
  } catch (error) {
    process.stderr.write(
      `pr-shepherd: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = EXIT.USAGE;
    return;
  }
  // Validate config before any GitHub work, so a bad or pre-v1 config file exits 78 up front.
  try {
    loadConfig();
    loadGithubApps();
  } catch (error) {
    if (!(error instanceof ShepherdError)) throw error;
    process.stderr.write(`pr-shepherd: ${error.message}\n`);
    process.exitCode = error.exitCode;
    return;
  }
  return runWithAuthScope(() =>
    runWithGithubTransport(mode, () => dispatch(dispatched), {
      verbose: extracted.args.includes("--verbose"),
    }),
  );
}

async function dispatch(argv: string[]): Promise<void> {
  const args = argv.slice(2); // strip node + script path

  const subcommand = args[0];

  if (subcommand === "--version" || subcommand === "-v") {
    process.stdout.write(`${readVersion()}\n`);
    return;
  }

  if (subcommand === "--help" || subcommand === "-h") {
    process.stdout.write(`${USAGE.top}\n`);
    return;
  }

  // Extraction deliberately precedes logging: it is a local,
  // GitHub/config/log-free read path for automation that already has a PR body.
  if (subcommand === "journal" && args[1] === "extract") {
    await handleJournalExtract(args.slice(2));
    return;
  }

  // The public command groups keep admin diagnostics out of the normal
  // command namespace. Keep this before setupLog because log-file reads the
  // log path and must not initialize/tee the log it is reporting.
  if (subcommand === "admin" && args[1] === "log-file") {
    // The log it reports may still sit under an older casing of the repository name. Help does
    // no I/O, so it moves nothing.
    if (!hasFlag(args, "--help") && !hasFlag(args, "-h")) migrateStateCasing();
    await handleLogFile(args.slice(2));
    return;
  }

  // Short-circuit all --help/-h before any I/O or logging.
  if (hasFlag(args, "--help") || hasFlag(args, "-h")) {
    if (isDefaultPollInvocation(subcommand)) {
      process.stdout.write(`${USAGE.default}\n`);
    } else {
      process.stdout.write(`${USAGE[helpKeyForArgs(args)]}\n`);
    }
    return;
  }

  // A read of one lock file: no GitHub, state writes, or log setup.
  if (subcommand === "admin" && args[1] === "watch-status") {
    await handleWatchStatus(args.slice(2));
    return;
  }

  // A local read of shipped files: no GitHub, git, or log I/O.
  if (subcommand === "playbook") {
    handlePlaybook(args.slice(1));
    return;
  }

  return dispatchLogged(argv);
}

async function dispatchLogged(argv: string[]): Promise<void> {
  const args = argv.slice(2);
  const subcommand = args[0];

  // Move state from older casings before anything reads state or creates the log's folder, which
  // would set the older log history aside (issue 979). A clean dry run moves nothing, so it also
  // skips the log: creating the lowercase log folder would do the same on the next run.
  const cleanDryRun = subcommand === "admin" && args[1] === "clean" && hasFlag(args, "--dry-run");
  if (!cleanDryRun) {
    migrateStateCasing();
    // Initialize the per-worktree log and install a stdout tee.
    await setupLog(argv);
  }

  if (isDefaultPollInvocation(subcommand)) {
    if (!validateDefaultPollArgs(args)) return;
    await handlePoll(args);
    return;
  }

  switch (subcommand) {
    case "apply":
      await handleApply(args.slice(1));
      break;
    case "suggest":
      await handleSuggest(args.slice(1));
      break;
    case "show":
      await handleShow(args.slice(1));
      break;
    case "stack":
      await handleStack(args.slice(1));
      break;
    case "admin":
      await handleAdmin(args.slice(1));
      break;
    case "subscriptions":
      await handleSubscriptions(args.slice(1));
      break;
    case "iterate":
      await handleIterate(args.slice(1));
      break;
    default:
      process.stderr.write(`Unknown subcommand: ${subcommand ?? "(none)"}\n`);
      process.stderr.write(`${USAGE.top}\n`);
      process.exitCode = EXIT.USAGE;
      return;
  }
}

async function handleApply(args: string[]): Promise<void> {
  const action = args[0];
  switch (action) {
    case "merge":
      await handleApplyMerge(args.slice(1));
      return;
    case "review":
      await handleResolve(args.slice(1));
      return;
    case "files":
      await handleMarkFilesAsViewed(args.slice(1));
      return;
    case "journal":
      await handleJournal(args.slice(1));
      return;
    case "check-blocker":
      await handleCheckBlocker(args.slice(1));
      return;
    case "queue-removal":
      await handleQueueRemoval(args.slice(1));
      return;
    default:
      process.stderr.write(`Unknown apply action: ${action ?? "(none)"}\n`);
      process.stderr.write(`${USAGE.apply}\n`);
      process.exitCode = EXIT.USAGE;
  }
}

async function handleAdmin(args: string[]): Promise<void> {
  switch (args[0]) {
    case "clean":
      await handleClean(args.slice(1));
      return;
    default:
      process.stderr.write(`Unknown admin command: ${args[0] ?? "(none)"}\n`);
      process.stderr.write(`${USAGE.admin}\n`);
      process.exitCode = EXIT.USAGE;
  }
}

function readVersion(): string {
  const pkgUrl = new URL("../package.json", import.meta.url);
  const pkg = JSON.parse(readFileSync(pkgUrl, "utf8")) as { version: string };
  return pkg.version;
}

// ---------------------------------------------------------------------------
// Subcommand handlers
// ---------------------------------------------------------------------------

async function handleLogFile(args: string[]): Promise<void> {
  if (maybePrintHelp(args, "admin log-file")) return;
  if (rejectUnknownFlags(args, "admin log-file", [])) return;
  const jsonOut =
    args.some((a) => a === "--format=json") ||
    (() => {
      const idx = args.indexOf("--format");
      return idx !== -1 && args[idx + 1] === "json";
    })();

  try {
    const result = await runLogFile();
    process.stdout.write(jsonOut ? `${JSON.stringify(result, null, 2)}\n` : `${result.path}\n`);
  } catch (e) {
    process.stderr.write(`pr-shepherd: admin log-file: ${String(e)}\n`);
    process.exitCode = errorToExitCode(e);
  }
}

const APPLY_REVIEW_FLAGS = [
  "--resolve-thread-ids",
  "--reply-thread-ids",
  "--minimize-comment-ids",
  "--dismiss-review-ids",
  "--message",
  "--require-sha",
  "--adopt-existing-replies",
];

async function handleResolve(args: string[]): Promise<void> {
  const command = "apply review";
  if (rejectUnknownFlags(args, command, APPLY_REVIEW_FLAGS)) return;
  const { prNumber, global: globalOpts, extra } = parseCommonArgs(args);
  if (rejectStrayArguments(extra)) return;

  const resolveThreadIds = parseList(getFlag(extra, "--resolve-thread-ids"));
  const replyThreadIds = parseList(getFlag(extra, "--reply-thread-ids"));
  const minimizeCommentIds = parseList(getFlag(extra, "--minimize-comment-ids"));
  const dismissReviewIds = parseList(getFlag(extra, "--dismiss-review-ids"));
  const dismissMessage = getFlag(extra, "--message") ?? undefined;
  const requireSha = getFlag(extra, "--require-sha") ?? undefined;
  const adoptExistingReplies = hasFlag(extra, "--adopt-existing-replies");

  warnPrrcThreadIds(resolveThreadIds);
  if (!validateRequireSha(requireSha)) return;
  if (rejectPrrcMinimizeIds(minimizeCommentIds).length > 0) return;

  const hasAction =
    resolveThreadIds.length > 0 ||
    replyThreadIds.length > 0 ||
    minimizeCommentIds.length > 0 ||
    dismissReviewIds.length > 0;
  if (!hasAction) {
    process.stderr.write(
      `pr-shepherd: ${command}: an action flag is required (--reply-thread-ids, --resolve-thread-ids, --minimize-comment-ids, or --dismiss-review-ids).\n`,
    );
    process.exitCode = EXIT.USAGE;
    return;
  }

  const result = await runResolveMutate({
    ...globalOpts,
    prNumber,
    resolveThreadIds,
    replyThreadIds,
    minimizeCommentIds,
    dismissReviewIds,
    dismissMessage,
    // `HEAD` reads this checkout's commit (read-only `git rev-parse HEAD`), as the shell would.
    requireSha: requireSha === "HEAD" ? await getLocalHeadSha() : requireSha,
    ...(adoptExistingReplies && { adoptExistingReplies }),
  });
  process.stdout.write(
    globalOpts.format === "json"
      ? `${JSON.stringify(result, null, 2)}\n`
      : `${formatMutateResult(result)}\n`,
  );
  const exitCode = applyReviewResultToExitCode(result);
  if (exitCode !== EXIT.OK) process.exitCode = exitCode;
}
