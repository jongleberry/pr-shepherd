import { EXIT, ShepherdError } from "../exit-codes.mts";
import type { RepoInfo } from "../github/client.mts";
import { readRestStackMembership, readRestStackTopology } from "../github/rest-stack-read.mts";
import { fetchRawSummaryPr } from "../github/poll-summary.mts";
import { summarizePollSummaryPr } from "../github/poll-summary-projector.mts";
import { stackAncestryGaps } from "../github/stack-read.mts";
import { mapPool } from "../util/pool.mts";
import { sanitizeBody } from "../github/http-utils.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import {
  restMergeStackGuardKey,
  type RestMergeStackGuard,
} from "../github/rest-merge-stack-guard.mts";
import type { StackLayerHead } from "./stack-lower-heads.mts";
import type { StackMemberRefs } from "../github/stack-read.mts";

/**
 * Validate the exact current native prefix before requesting a stack merge. Returns each prefix
 * layer's validated head, or undefined when the PR is not in a native stack.
 */
export async function validateRestStackMergeReadiness(
  pr: number,
  repo: RepoInfo,
  sha: string,
  expectedStack?: RestMergeStackGuard,
): Promise<StackLayerHead[] | undefined> {
  const initialMembership = await readRestStackMembership(pr, repo);
  if (!initialMembership) {
    if (expectedStack) fail("Expected native stack is no longer present");
    return undefined;
  }
  if (
    expectedStack &&
    (initialMembership.number !== expectedStack.number ||
      initialMembership.base.ref !== expectedStack.baseRefName)
  )
    fail("Expected native stack identity or trunk changed");
  const topology = await readRestStackTopology(pr, repo);
  const index = topology.ordered.findIndex((member) => member.number === pr);
  if (index < 0 || topology.ordered[index]?.headRefOid !== sha)
    fail("Stack head changed before merge");
  const prefix = topology.ordered.slice(0, index + 1);
  if (
    expectedStack &&
    restMergeStackGuardKey(expectedStack) !==
      restMergeStackGuardKey({
        number: topology.stackNumber,
        baseRefName: initialMembership.base.ref,
        prefix: prefix.map(guardMember),
      })
  )
    fail("Expected native stack prefix or parent boundaries changed");
  if (prefix.some((member) => !["OPEN", "MERGED"].includes(member.state)))
    fail("Stack prefix has a closed or unverified dependency");
  const open = prefix.filter((member) => member.state === "OPEN");
  const membership = await readRestStackMembership(pr, repo);
  if (
    membership &&
    (membership.number !== initialMembership.number ||
      membership.base.ref !== initialMembership.base.ref)
  )
    fail("Native stack identity or trunk changed while validating merge readiness");
  if (!membership || open[0]?.baseRefName !== membership.base.ref)
    fail("Bottom open stack layer does not target the trunk");
  if (stackAncestryGaps(prefix).length > 0) fail("Stack prefix has stale parent boundaries");
  await mapPool(open, 4, async (member) => {
    const receipt = await readReadyReceipt(member, pr, repo);
    if (receipt.status === "unverified")
      fail(
        `PR #${member.number} READY receipt could not be verified because the GraphQL re-read failed (${receipt.error}); wait for the rate limit or outage to clear, or check API access`,
      );
    if (receipt.status === "missing")
      fail(`PR #${member.number} has no current Shepherd READY receipt`);
  });
  const latest = await readRestStackTopology(pr, repo);
  const finalMembership = await readRestStackMembership(pr, repo);
  if (
    !finalMembership ||
    finalMembership.number !== initialMembership.number ||
    finalMembership.base.ref !== initialMembership.base.ref ||
    JSON.stringify(finalMembership.pull_requests.map((member) => member.number)) !==
      JSON.stringify(latest.ordered.map((member) => member.number)) ||
    latest.stackNumber !== topology.stackNumber ||
    JSON.stringify(latest.ordered) !== JSON.stringify(topology.ordered)
  )
    fail("Native stack changed while validating merge readiness");
  return prefix.map((member) => ({ pr: member.number, headRefOid: member.headRefOid }));
}

/**
 * A READY receipt hashes the evidence its one-PR session read, and REST and GraphQL snapshots of
 * the same PR hash differently. This command always runs over REST, but a stack whose layers were
 * shepherded over GraphQL earned GraphQL receipts, so a layer the REST snapshot cannot match is
 * read once more over GraphQL. A refused or failed GraphQL read leaves the layer unproven, which
 * stays a refusal but is reported as unverified with the error rather than as a missing receipt.
 */
async function readReadyReceipt(
  member: StackMemberRefs,
  stackPr: number,
  repo: RepoInfo,
): Promise<{ status: "ready" | "missing" } | { status: "unverified"; error: string }> {
  const read = async (): Promise<"changed" | "ready" | "no-receipt"> => {
    const raw = await fetchRawSummaryPr(member.number, repo);
    if (raw.headRefOid !== member.headRefOid || raw.baseRefOid !== member.baseRefOid)
      return "changed";
    const summary = await summarizePollSummaryPr(raw, repo, { stackPrNumber: stackPr });
    return summary.readyReceipt === true ? "ready" : "no-receipt";
  };
  const first = await read();
  if (first !== "no-receipt") return { status: first === "ready" ? "ready" : "missing" };
  return runWithGithubTransport("graphql", read).then(
    (second) => ({ status: second === "ready" ? "ready" : "missing" }) as const,
    (error: unknown) => ({
      status: "unverified" as const,
      error: oneLineError(error),
    }),
  );
}

/** Upstream error text goes to stderr: keep it on one line, redacted and bounded. */
function oneLineError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  // C0/C1 controls, Unicode line/paragraph separators, and bidi formatting marks.
  // oxlint-disable-next-line no-control-regex -- stripping control characters is the point
  const unsafe = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g;
  return sanitizeBody(message.replace(unsafe, " ").trim());
}

function guardMember(member: StackMemberRefs) {
  return {
    pr: member.number,
    headRefName: member.headRefName,
    headRefOid: member.headRefOid,
    baseRefName: member.baseRefName,
  };
}

function fail(message: string): never {
  throw new ShepherdError(
    `${message}; rerun \`pr-shepherd stack <PR> --merge\` before applying this request`,
    EXIT.UNAVAILABLE,
  );
}
