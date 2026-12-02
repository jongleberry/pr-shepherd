import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import {
  apply,
  directory,
  harness,
  input,
  key,
} from "../../test-helpers/github/merge-boundary-support.mts";
import { join } from "node:path";
import { mergeHead, mergeUuid } from "../../test-helpers/github/merge-wire.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import {
  mergeRequestStatusPath,
  readMergeRequest,
  writeMergeRequest,
} from "../state/merge-request.mts";
import { readRepoMergeMethod, writeRepoMergeMethod } from "../state/merge-method-cache.mts";
import { runApplyMerge } from "./apply-merge.mts";

const applyDefault = () =>
  runWithGithubTransport("rest", () =>
    runApplyMerge({ ...input, mergeAction: "default", mergeMethod: undefined }),
  );
const syncRequests = () =>
  harness.wire.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/merge"));
const asyncSubmissions = () =>
  harness.wire.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/merge-async"));
const pendingDefault = () => {
  harness.fixture.submitBody = {
    status: "pending",
    details: {
      uuid: mergeUuid,
      expected_head_sha: mergeHead,
      merge_action: "default",
      bypass_rules: false,
    },
  };
};
const merged = { merged: true, sha: "d".repeat(40), message: "Pull Request successfully merged" };

describe("synchronous fallback is sent at most once per request", () => {
  it("reports uncertain instead of resending after a 2xx that did not merge", async () => {
    pendingDefault();
    await applyDefault();
    harness.fixture.pollStatus = 403;
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = {};
    await expect(applyDefault()).resolves.toMatchObject({ status: "failed" });
    const repeat = await applyDefault();
    expect(repeat).toMatchObject({ status: "failed", uncertain: true });
    expect(repeat.details.message).toContain("already sent");
    expect(syncRequests()).toHaveLength(1);
  });

  it("reports uncertain instead of resending after an unknown (5xx) outcome", async () => {
    await apply();
    harness.fixture.pollStatus = 404;
    harness.fixture.syncStatus = 502;
    await expect(apply()).rejects.toMatchObject({ status: 502 });
    await expect(apply()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(syncRequests()).toHaveLength(1);
  });

  it("lets only one of two concurrent resumers send the fallback", async () => {
    await apply();
    harness.fixture.pollStatus = 403;
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = merged;
    const hold = Promise.withResolvers<void>();
    harness.fixture.syncHold = hold.promise;
    const first = apply();
    for (let tries = 0; syncRequests().length === 0 && tries < 200; tries += 1) await delay(5);
    // The first resumer's synchronous merge is in flight; the second resumes the same request.
    const second = apply();
    await delay(100);
    hold.resolve();
    await expect(first).resolves.toMatchObject({ status: "merged" });
    const repeat = await second;
    expect(repeat).toMatchObject({ status: "failed", uncertain: true });
    expect(repeat.details.message).toContain("already sent");
    expect(syncRequests()).toHaveLength(1);
  });
});

describe("a live run holding the merge-request lock", () => {
  it("makes a resumer report uncertain instead of sending the fallback", async () => {
    await apply();
    writeFileSync(
      join(directory, "owner", "repo", "1", "merge-request.lock"),
      JSON.stringify({ pid: process.pid, token: "other-run" }),
    );
    harness.fixture.pollStatus = 403;
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = merged;
    const result = await apply();
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain("Another merge request");
    expect(syncRequests()).toHaveLength(0);
  });
});

describe("status writes from a stale snapshot", () => {
  it("keep the sent marker another resumer recorded during a readable status read", async () => {
    await apply();
    const record = (await readMergeRequest(key))!;
    harness.fixture.onPoll = () =>
      writeFileSync(
        mergeRequestStatusPath(key, record),
        JSON.stringify({ ...record, syncMergeSent: true }),
      );
    await expect(apply()).resolves.toMatchObject({ status: "pending" });
    harness.fixture.onPoll = undefined;
    await expect(readMergeRequest(key)).resolves.toMatchObject({ syncMergeSent: true });
    harness.fixture.pollStatus = 403;
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = merged;
    await expect(apply()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(syncRequests()).toHaveLength(0);
  });
});

describe("retiring a request after its synchronous fallback", () => {
  it("never removes a successor recorded while the fallback was in flight", async () => {
    await apply();
    harness.fixture.pollStatus = 403;
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = merged;
    const hold = Promise.withResolvers<void>();
    harness.fixture.syncHold = hold.promise;
    const first = apply();
    for (let tries = 0; syncRequests().length === 0 && tries < 200; tries += 1) await delay(5);
    const successor = { version: 1 as const, options: input, startedAtUnix: 99 };
    await writeMergeRequest(key, successor);
    hold.resolve();
    await expect(first).resolves.toMatchObject({ status: "merged" });
    await expect(readMergeRequest(key)).resolves.toEqual(successor);
  });
});

describe("superseding an unreadable default request", () => {
  const retry = () =>
    runWithGithubTransport("rest", () =>
      runApplyMerge({ ...input, mergeAction: "direct_merge", mergeMethod: "squash" }),
    );

  it("records the superseded UUID on the successor and names it", async () => {
    harness.fixture.repoSettings = { allow_merge_commit: true, allow_squash_merge: true };
    pendingDefault();
    await applyDefault();
    harness.fixture.pollStatus = 403;
    await applyDefault();
    harness.fixture.submitBody = { ...harness.fixture.submitBody };
    harness.fixture.submitBody.details = {
      ...harness.fixture.submitBody.details,
      merge_action: "direct_merge",
      merge_method: "squash",
      uuid: "11111111-2222-4333-8444-555555555555",
    };
    const result = await retry();
    expect(result).toMatchObject({ status: "pending" });
    expect(result.note).toContain(mergeUuid);
    await expect(readMergeRequest(key)).resolves.toMatchObject({
      options: { mergeAction: "direct_merge" },
      supersededUuid: mergeUuid,
    });
  });

  it("no longer supersedes once a later status read is readable", async () => {
    harness.fixture.repoSettings = { allow_merge_commit: true, allow_squash_merge: true };
    pendingDefault();
    harness.fixture.pollBody = harness.fixture.submitBody;
    await applyDefault();
    harness.fixture.pollStatus = 403;
    await applyDefault();
    harness.fixture.pollStatus = 200;
    await expect(applyDefault()).resolves.toMatchObject({ status: "pending" });
    await expect(readMergeRequest(key)).resolves.not.toHaveProperty("statusUnreadable");
    await expect(retry()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(asyncSubmissions()).toHaveLength(1);
  });
});

describe("cached merge method drift", () => {
  it("drops the cache and goes asynchronous when the settings now allow another method", async () => {
    await writeRepoMergeMethod(
      { owner: "owner", repo: "repo" },
      { method: "squash", reason: "merge-async-status-403", recordedAt: 1 },
    );
    harness.fixture.repoSettings = { allow_merge_commit: true, allow_squash_merge: true };
    pendingDefault();
    await expect(applyDefault()).resolves.toMatchObject({ status: "pending" });
    expect(syncRequests()).toHaveLength(0);
    await expect(readRepoMergeMethod(key)).resolves.toBeNull();
  });
});
