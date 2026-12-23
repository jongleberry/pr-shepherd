import { EXIT } from "../exit-codes.mts";
import { FLAGS_WITH_VALUES } from "./arg-flags.mts";

/**
 * Issue 946: `apply review` and `show` take one PR and comma-separated IDs, so any other bare word
 * is a mistake, most often space-separated IDs. Refuse it instead of dropping it.
 */
export function rejectStrayArguments(
  extra: string[],
  command = "apply review",
  idsFlag = "--resolve-thread-ids",
): boolean {
  for (let i = 0; i < extra.length; i += 1) {
    const arg = extra[i]!;
    if (arg.startsWith("-")) {
      if (FLAGS_WITH_VALUES.has(arg)) i += 1;
      continue;
    }
    process.stderr.write(
      `pr-shepherd: ${command}: unexpected argument "${arg}". Separate IDs with commas (${idsFlag} A,B), and name one PR. See pr-shepherd ${command} --help.\n`,
    );
    process.exitCode = EXIT.USAGE;
    return true;
  }
  return false;
}

export function rejectPrrcMinimizeIds(ids: string[]): string[] {
  const prrcIds = ids.filter((id) => id.startsWith("PRRC_"));
  if (prrcIds.length > 0) {
    process.stderr.write(
      `pr-shepherd: apply review: --minimize-comment-ids contains thread comment IDs (PRRC_*): ${prrcIds.join(", ")}. Thread comments cannot be minimized individually — resolve the parent thread using --resolve-thread-ids with the PRRT_* thread ID instead.\n`,
    );
    process.exitCode = EXIT.DATAERR;
  }
  return prrcIds;
}

export function warnPrrcThreadIds(ids: string[]): string[] {
  const prrcIds = ids.filter((id) => id.startsWith("PRRC_"));
  if (prrcIds.length > 0) {
    process.stderr.write(
      `pr-shepherd: apply review: warning: --resolve-thread-ids contains comment IDs (PRRC_*) instead of thread IDs (PRRT_*): ${prrcIds.join(", ")}. The resolveReviewThread mutation requires PRRT_* thread IDs. Run a GraphQL query for pullRequest.reviewThreads to get the correct IDs.\n`,
    );
  }
  return prrcIds;
}

export function validateRequireSha(sha: string | undefined): boolean {
  if (sha === undefined || sha === "HEAD") return true;
  if (/^[0-9a-f]{40}$/.test(sha)) return true;
  process.stderr.write(
    `pr-shepherd: apply review: --require-sha must be HEAD or a full 40-character lowercase hex SHA, got "${sha}". Short SHAs will never match GitHub's headRefOid.\n`,
  );
  process.exitCode = EXIT.DATAERR;
  return false;
}
