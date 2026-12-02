import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { describe, expect, it, onTestFinished } from "vitest";
import { apply, harness, input, key } from "../../test-helpers/github/merge-boundary-support.mts";
import { mergeHead, mergeUuid } from "../../test-helpers/github/merge-wire.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import {
  mergeRequestPath,
  mergeRequestStatusPath,
  readMergeRequest,
} from "../state/merge-request.mts";
import { runApplyMerge } from "./apply-merge.mts";

const syncRequests = () =>
  harness.wire.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/merge"));

describe("a refused read whose request another run read since", () => {
  it("does not send the synchronous fallback", async () => {
    await apply();
    const record = (await readMergeRequest(key))!;
    // Another run records a readable status while this run's status read is refused.
    harness.fixture.onPoll = () =>
      writeFileSync(
        mergeRequestStatusPath(key, record),
        JSON.stringify({ ...record, statusRevision: randomUUID() }),
      );
    harness.fixture.pollStatus = 403;
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = { merged: true, sha: "d".repeat(40), message: "merged" };
    const result = await apply();
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain("no synchronous fallback was sent");
    expect(syncRequests()).toHaveLength(0);
    await expect(readMergeRequest(key)).resolves.not.toHaveProperty("syncMergeSent");
  });
});

describe("a readable pending status whose record update finds the lock busy", () => {
  it("reports uncertain even when this run's snapshot had no unreadable marker", async () => {
    await apply();
    writeFileSync(
      mergeRequestPath(key).replace("merge-async.json", "merge-request.lock"),
      JSON.stringify({ pid: process.pid, token: "other-run" }),
    );
    const result = await apply();
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain("was not recorded");
  });
});

describe("a resumer whose request was replaced in the same second", () => {
  it("does not send the fallback for the successor that shares its options and start time", async () => {
    await apply();
    const original = (await readMergeRequest(key))!;
    expect(original.claimId).toBeDefined();
    // While this resumer reads the status, another run retires the request and claims identical
    // options within the same second.
    const successor = {
      version: 1 as const,
      options: original.options,
      startedAtUnix: original.startedAtUnix,
      claimId: randomUUID(),
    };
    harness.fixture.onPoll = () =>
      writeFileSync(mergeRequestPath(key), `${JSON.stringify(successor)}\n`);
    harness.fixture.pollStatus = 403;
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = { merged: true, sha: "d".repeat(40), message: "merged" };
    const result = await apply();
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain("Another merge request");
    expect(syncRequests()).toHaveLength(0);
    await expect(readMergeRequest(key)).resolves.toEqual(successor);
  });
});

describe("a refused status read observed before a readable one", () => {
  it("does not mark the request unreadable after another run recorded a readable status", async () => {
    harness.fixture.repoSettings = { allow_merge_commit: true, allow_squash_merge: true };
    harness.fixture.submitBody = {
      status: "pending",
      details: {
        uuid: mergeUuid,
        expected_head_sha: mergeHead,
        merge_action: "default",
        bypass_rules: false,
      },
    };
    harness.fixture.pollBody = harness.fixture.submitBody;
    const applyDefault = () =>
      runWithGithubTransport("rest", () =>
        runApplyMerge({ ...input, mergeAction: "default", mergeMethod: undefined }),
      );
    await applyDefault();
    // The refused resumer pauses while it resolves the merge method.
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    harness.fixture.repoHold = () => {
      reached.resolve();
      return release.promise;
    };
    onTestFinished(() => release.resolve());
    harness.fixture.pollStatus = 403;
    const refused = applyDefault();
    const deadline = setTimeout(
      () => reached.reject(new Error("refused resumer never read the repository settings in 2s")),
      2000,
    );
    await reached.promise.finally(() => clearTimeout(deadline));
    harness.fixture.repoHold = undefined;
    // Another run reads the same pending status, now readable, and records it.
    harness.fixture.pollStatus = 200;
    await expect(applyDefault()).resolves.toMatchObject({ status: "pending" });
    const readable = await readMergeRequest(key);
    expect(readable?.statusRevision).toBeDefined();
    release.resolve();
    await expect(refused).resolves.toMatchObject({ status: "failed", uncertain: true });
    await expect(readMergeRequest(key)).resolves.toEqual(readable);
    // The direct_merge retry stays blocked: the request is not marked unreadable.
    await expect(
      runWithGithubTransport("rest", () =>
        runApplyMerge({ ...input, mergeAction: "direct_merge", mergeMethod: "squash" }),
      ),
    ).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(
      harness.wire.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/merge-async")),
    ).toHaveLength(1);
  });
});
