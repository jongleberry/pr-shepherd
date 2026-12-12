import { expect } from "vitest";
import { wire, serve, pull, repo, prefix } from "./rest-read.test-support.mts";
import { runWithGithubTransport } from "../../src/github/transport.mts";
import { fetchRawSummaryPr } from "../../src/github/poll-summary.mts";
import { fingerprintRawSummaryPr } from "../../src/github/poll-summary-fingerprint.mts";
import { writeReadyReceipt } from "../../src/state/ready-receipts.mts";
import { runApplyMerge } from "../../src/commands/apply-merge.mts";
import type { RestMergeStackGuard } from "../../src/github/rest-merge.mts";
import { onSettingsRead, syncMerge, type StackChange } from "./stack-hooks.test-support.mts";

export const lowerSha = "a".repeat(40);
export const upperSha = "c".repeat(40);
export const stack = {
  number: 42,
  node_id: "STACK_42",
  base: { ref: "main" },
  pull_requests: [{ number: 101 }, { number: 102 }],
};
export const expectedStack: RestMergeStackGuard = {
  number: 42,
  baseRefName: "main",
  prefix: [
    { pr: 101, headRefName: "user-model", headRefOid: lowerSha, baseRefName: "main" },
    { pr: 102, headRefName: "user-api", headRefOid: upperSha, baseRefName: "user-model" },
  ],
};

export async function stackedServer(submitsDefault = false) {
  const fixture = {
    nativeStack: structuredClone(stack) as typeof stack | null,
    changeMembershipAfterFinalTopology: false,
    changeMembershipAfterInitialTopology: undefined as "identity" | "trunk" | undefined,
    viewerReads: 0,
    viewerStatus: 200,
    viewerMessage: "Resource not accessible by integration",
    viewerHeaders: {} as Record<string, string>,
    upperBaseSha: lowerSha,
    lowerHeadSha: lowerSha,
    upperBaseName: "user-model",
    upperHeadSha: upperSha,
    changeDuringValidation: false,
    bottomState: "open",
    bottomMergedAt: null as string | null,
    bottomBase: "main",
    upperReads: 0,
    lowerReads: 0,
    /** The Nth read of PR 101 sees a pushed head; 0 never moves it. */
    moveLowerAtRead: 0,
    /** The Nth read of PR 101 fails with a 500; 0 never fails. */
    failLowerAtRead: 0,
    stackListReads: 0,
    stackListStatus: 200,
    /** Runs on the Nth stack-list read, before it is served, so every later read sees the change. */
    mutateStackAtListRead: 0,
    mutateStack: undefined as undefined | (() => void),
    changeFinalTopology: false,
    mergeStatus: 200,
    allowMergeCommit: !submitsDefault,
    stackChange: undefined as StackChange | undefined,
    submitted: { uuid: "630b9d5e-3f2a-4f7e-8b0c-2d5f9a8c1e42", expected_head_sha: upperSha },
  };
  await serve((request, response) => {
    const path = request.path.split("?")[0];
    if (path === "/user") {
      response.statusCode = fixture.viewerStatus;
      for (const [name, value] of Object.entries(fixture.viewerHeaders))
        response.setHeader(name, value);
      fixture.viewerReads += 1;
      if (fixture.changeMembershipAfterInitialTopology && fixture.viewerReads === 1) {
        if (fixture.changeMembershipAfterInitialTopology === "identity")
          fixture.nativeStack!.number = 43;
        else fixture.nativeStack!.base.ref = "new-trunk";
      }
      if (fixture.changeMembershipAfterFinalTopology && fixture.viewerReads === 2)
        fixture.nativeStack!.pull_requests.reverse();
      response.end(
        fixture.viewerStatus === 200
          ? '{"login":"author"}'
          : JSON.stringify({ message: fixture.viewerMessage }),
      );
    } else if (path === `${prefix}/stacks`) {
      response.statusCode = fixture.stackListStatus;
      fixture.stackListReads += 1;
      if (fixture.stackListReads === fixture.mutateStackAtListRead) fixture.mutateStack?.();
      response.end(JSON.stringify(fixture.nativeStack ? [fixture.nativeStack] : []));
    } else if (path === `${prefix}/stacks/${fixture.nativeStack?.number}`)
      response.end(JSON.stringify(fixture.nativeStack));
    else if (path === `${prefix}/pulls/100`)
      response.end(
        JSON.stringify({
          ...pull,
          id: 100000,
          node_id: "PR_100",
          number: 100,
          merged: false,
          head: { ...pull.head, ref: "user-base", sha: "9".repeat(40) },
          base: { ref: "main", sha: "b".repeat(40) },
        }),
      );
    else if (path === `${prefix}/pulls/101`) {
      fixture.lowerReads += 1;
      if (fixture.lowerReads === fixture.moveLowerAtRead) fixture.lowerHeadSha = "f".repeat(40);
      if (fixture.lowerReads === fixture.failLowerAtRead) {
        response.statusCode = 500;
        response.end('{"message":"boom"}');
        return;
      }
      response.end(
        JSON.stringify({
          ...pull,
          state: fixture.bottomState,
          merged_at: fixture.bottomMergedAt,
          head: { ...pull.head, sha: fixture.lowerHeadSha },
          base: { ref: fixture.bottomBase, sha: "b".repeat(40) },
        }),
      );
    } else if (path === `${prefix}/pulls/102`) {
      fixture.upperReads += 1;
      if (fixture.changeFinalTopology && fixture.upperReads === 5)
        fixture.upperHeadSha = "d".repeat(40);
      response.end(
        JSON.stringify({
          ...pull,
          id: 100002,
          node_id: "PR_102",
          number: 102,
          merged: false,
          head: { ...pull.head, ref: "user-api", sha: fixture.upperHeadSha },
          base: { ref: fixture.upperBaseName, sha: fixture.upperBaseSha },
        }),
      );
    } else if (path === prefix) {
      if (fixture.changeDuringValidation) fixture.upperHeadSha = "d".repeat(40);
      onSettingsRead(fixture, stack);
      response.end(
        JSON.stringify({ allow_merge_commit: fixture.allowMergeCommit, allow_squash_merge: true }),
      );
    } else if (path?.endsWith("/protection")) {
      response.statusCode = submitsDefault ? 404 : 200;
      response.end(submitsDefault ? '{"message":"Branch not protected"}' : "{}");
    } else if (path?.endsWith("check-runs")) response.end('{"total_count":0,"check_runs":[]}');
    else if (path?.endsWith("check-suites")) response.end('{"total_count":0,"check_suites":[]}');
    else if (path?.endsWith("actions/runs")) response.end('{"total_count":0,"workflow_runs":[]}');
    else if (path?.includes("/merge-async") && ["PUT", "GET"].includes(request.method)) {
      response.statusCode = request.method === "PUT" ? 202 : fixture.mergeStatus;
      response.end(
        JSON.stringify({
          status: "pending",
          details: {
            ...fixture.submitted,
            merge_action: submitsDefault ? "default" : "direct_merge",
            ...(!submitsDefault && { merge_method: "squash" }),
            bypass_rules: false,
          },
        }),
      );
    } else if (path === `${prefix}/pulls/102/merge`) syncMerge(response, fixture, stack);
    else response.end("[]");
  });
  return fixture;
}

export async function certify(prs: number[]) {
  await runWithGithubTransport("rest", async () => {
    for (const pr of prs) {
      const raw = await fetchRawSummaryPr(pr, repo);
      const fingerprint = fingerprintRawSummaryPr(raw);
      expect(fingerprint).not.toBeNull();
      await writeReadyReceipt({
        version: 1,
        owner: repo.owner,
        repo: repo.name,
        pr,
        headRefOid: raw.headRefOid,
        baseRefOid: raw.baseRefOid,
        status: "READY",
        isDraft: false,
        readinessFingerprint: fingerprint!,
        recordedAtUnix: Math.floor(Date.now() / 1000),
      });
    }
  });
}
export const apply = (
  guard?: RestMergeStackGuard,
  mergeAction = "direct_merge" as "direct_merge" | "default",
) =>
  runWithGithubTransport("rest", () =>
    runApplyMerge({
      prNumber: 102,
      targetRepository: repo,
      requireSha: upperSha,
      mergeAction,
      ...(mergeAction === "direct_merge" && { mergeMethod: "squash" }),
      ...(guard && { expectedStack: guard }),
    }),
  );
// GraphQL reads are POSTs: the fallback receipt read is not a mutation.
export const mutations = () =>
  wire.requests.filter((request) => request.method !== "GET" && !request.path.endsWith("/graphql"));
