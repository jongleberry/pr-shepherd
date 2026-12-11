/* eslint-disable max-lines */
import { existsSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mergeWire, mergeHead, mergeUuid } from "../../test-helpers/github/merge-wire.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import { _resetTokenCache } from "../github/http.mts";
import { _resetLogState } from "../log/log-file.mts";
import { readMergeRequest } from "../state/merge-request.mts";
import { readRepoMergeMethod, writeRepoMergeMethod } from "../state/merge-method-cache.mts";
import { formatApplyMergeResult } from "../cli/apply-merge-handler.mts";
import { runApplyMerge } from "./apply-merge.mts";
import { isMergeRequestFile, removeMergeRequestUnderLock } from "./clean-locks.mts";

let harness: Awaited<ReturnType<typeof mergeWire>>;
let directory: string;
const key = { owner: "owner", repo: "repo", pr: 1 };
const input = {
  prNumber: 1,
  targetRepository: { owner: "owner", name: "repo" },
  requireSha: mergeHead,
  mergeAction: "default" as const,
};
const apply = (overrides: Partial<Parameters<typeof runApplyMerge>[0]> = {}) =>
  runWithGithubTransport("rest", () => runApplyMerge({ ...input, ...overrides }));
const syncRequests = () =>
  harness.wire.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/merge"));
const asyncSubmissions = () =>
  harness.wire.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/merge-async"));
const repoReads = () => harness.wire.requests.filter((r) => r.path === "/repos/owner/repo");
const cachePath = () => join(directory, "owner", "repo", "merge-method.json");
const mergedBody = {
  merged: true,
  sha: "d".repeat(40),
  message: "Pull Request successfully merged",
};

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "pr-shepherd-default-route-"));
  harness = await mergeWire();
  for (const name of [
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "http_proxy",
    "https_proxy",
    "NO_PROXY",
    "no_proxy",
  ])
    vi.stubEnv(name, "");
  vi.stubEnv("CLAUDE_CODE_REMOTE", "");
  vi.stubEnv("GH_TOKEN", "test-token");
  vi.stubEnv("PR_SHEPHERD_LOG_DISABLED", "1");
  vi.stubEnv("PR_SHEPHERD_STATE_DIR", directory);
  vi.stubGlobal("fetch", harness.wire.fetch);
  _resetTokenCache();
  _resetLogState();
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
});
afterEach(async () => {
  await harness.wire.close();
  await rm(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  _resetTokenCache();
});

describe("default merge action with an unreadable asynchronous status", () => {
  it("merges synchronously with the repository's only method and caches it", async () => {
    await expect(apply()).resolves.toMatchObject({ status: "pending" });
    harness.fixture.pollStatus = 403;
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = mergedBody;
    const result = await apply();
    expect(result).toMatchObject({
      status: "merged",
      merge_route: "sync-fallback",
      details: { sha: "d".repeat(40) },
    });
    expect(syncRequests()).toHaveLength(1);
    expect(syncRequests()[0]?.body).toEqual({ sha: mergeHead, merge_method: "squash" });
    expect(asyncSubmissions()).toHaveLength(1);
    await expect(readMergeRequest(key)).resolves.toBeNull();
    const cached = JSON.parse(await readFile(cachePath(), "utf8"));
    expect(cached).toMatchObject({ method: "squash", reason: "merge-async-status-403" });
    expect(typeof cached.recordedAt).toBe("number");
    expect(formatApplyMergeResult(result)).toContain("merge_route: sync-fallback");
  });

  it("records the 404 reason for an expired UUID", async () => {
    await apply();
    harness.fixture.pollStatus = 404;
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = mergedBody;
    await apply();
    await expect(readRepoMergeMethod(key)).resolves.toMatchObject({
      reason: "merge-async-status-404",
    });
  });

  it("does not guess when several methods are allowed and names the exact retries", async () => {
    harness.fixture.repoSettings = {
      allow_merge_commit: true,
      allow_squash_merge: true,
      allow_rebase_merge: false,
    };
    await apply();
    harness.fixture.pollStatus = 403;
    const result = await apply();
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain("--merge-action direct_merge --method merge");
    expect(result.details.message).toContain("--merge-action direct_merge --method squash");
    expect(syncRequests()).toHaveLength(0);
    await expect(readRepoMergeMethod(key)).resolves.toBeNull();
  });

  it("lets the named direct_merge retry supersede the unreadable default request", async () => {
    harness.fixture.repoSettings = { allow_merge_commit: true, allow_squash_merge: true };
    await apply();
    harness.fixture.pollStatus = 403;
    await apply();
    harness.fixture.submitBody = {
      status: "pending",
      details: {
        uuid: mergeUuid,
        expected_head_sha: mergeHead,
        merge_action: "direct_merge",
        merge_method: "squash",
        bypass_rules: false,
      },
    };
    await expect(
      apply({ mergeAction: "direct_merge", mergeMethod: "squash" }),
    ).resolves.toMatchObject({ status: "pending" });
    expect(asyncSubmissions()).toHaveLength(2);
    expect(asyncSubmissions()[1]?.body).toMatchObject({ merge_method: "squash" });
  });

  it("never sends a synchronous merge on a merge-queue repository", async () => {
    harness.fixture.rules = [{ type: "merge_queue" }];
    await apply();
    harness.fixture.pollStatus = 403;
    const result = await apply();
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain("--merge-action direct_merge --method <m>");
    expect(syncRequests()).toHaveLength(0);
    expect(repoReads()).toHaveLength(0);
    await expect(readRepoMergeMethod(key)).resolves.toBeNull();
  });

  it("does not guess when the branch rules cannot be read", async () => {
    harness.fixture.rulesStatus = 403;
    await apply();
    harness.fixture.pollStatus = 403;
    await expect(apply()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(syncRequests()).toHaveLength(0);
  });

  it("never falls back for a direct_merge request without a method", async () => {
    harness.fixture.submitBody = {
      status: "pending",
      details: {
        uuid: mergeUuid,
        expected_head_sha: mergeHead,
        merge_action: "direct_merge",
        bypass_rules: false,
      },
    };
    await apply({ mergeAction: "direct_merge" });
    harness.fixture.pollStatus = 403;
    await expect(apply({ mergeAction: "direct_merge" })).resolves.toMatchObject({
      status: "failed",
      uncertain: true,
    });
    expect(syncRequests()).toHaveLength(0);
    expect(repoReads()).toHaveLength(0);
  });

  it("does not guess when the branch rules read fails outright", async () => {
    harness.fixture.rulesStatus = 500;
    await apply();
    harness.fixture.pollStatus = 403;
    await expect(apply()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(syncRequests()).toHaveLength(0);
  });

  it("does not guess when the repository settings cannot be read", async () => {
    harness.fixture.repoStatus = 403;
    await apply();
    harness.fixture.pollStatus = 403;
    await expect(apply()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(syncRequests()).toHaveLength(0);
  });

  it("keeps the request and claims no merge when the fallback's 2xx did not merge", async () => {
    await apply();
    harness.fixture.pollStatus = 403;
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = {};
    const result = await apply();
    expect(result).toMatchObject({ status: "failed" });
    expect(result.details.message).not.toContain("merged synchronously");
    await expect(readMergeRequest(key)).resolves.not.toBeNull();
  });

  it("drops the learned method when the synchronous fallback is refused as not allowed", async () => {
    await apply();
    harness.fixture.pollStatus = 403;
    harness.fixture.syncBody = { message: "Squash merges are not allowed on this repository." };
    await expect(apply()).rejects.toMatchObject({ status: 405 });
    await expect(readRepoMergeMethod(key)).resolves.toBeNull();
  });

  it("does not guess when the repository settings name no allowed method", async () => {
    harness.fixture.repoSettings = {};
    await apply();
    harness.fixture.pollStatus = 403;
    await expect(apply()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(syncRequests()).toHaveLength(0);
  });

  it("lets a merged pull win over the unreadable status", async () => {
    await apply();
    harness.fixture.pollStatus = 403;
    harness.fixture.snapshot.merged = true;
    await expect(apply()).resolves.toMatchObject({ status: "merged" });
    expect(syncRequests()).toHaveLength(0);
    expect(repoReads()).toHaveLength(0);
  });

  it("retires the request and surfaces a definite refusal of the synchronous merge", async () => {
    await apply();
    harness.fixture.pollStatus = 403;
    await expect(apply()).rejects.toMatchObject({ status: 405 });
    await expect(readMergeRequest(key)).resolves.toBeNull();
  });
});

describe("cached repository merge method", () => {
  const cache = () =>
    writeRepoMergeMethod(
      { owner: "owner", repo: "repo" },
      { method: "squash", reason: "merge-async-status-403", recordedAt: 1 },
    );

  it("skips merge-async and merges synchronously with the cached method", async () => {
    await cache();
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = mergedBody;
    const result = await apply();
    expect(result).toMatchObject({ status: "merged", merge_route: "cached-method" });
    expect(asyncSubmissions()).toHaveLength(0);
    expect(syncRequests()[0]?.body).toEqual({ sha: mergeHead, merge_method: "squash" });
    // A cache hit re-reads the settings: the cached method must still be the only one allowed.
    expect(repoReads()).toHaveLength(1);
    await expect(readMergeRequest(key)).resolves.toBeNull();
    expect(formatApplyMergeResult(result)).toContain("merge_route: cached-method");
  });

  it("records a failed response when the cached 2xx did not merge, so a new head can submit", async () => {
    await cache();
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = {};
    const result = await apply();
    expect(result).toMatchObject({ status: "failed", merge_route: "cached-method" });
    expect(result.details.message).not.toContain("merged synchronously");
    await expect(readMergeRequest(key)).resolves.toMatchObject({
      response: { status: "failed" },
    });
    // The same head replays the recorded failure and sends nothing.
    await expect(apply()).resolves.toMatchObject({ status: "failed" });
    expect(syncRequests()).toHaveLength(1);
    expect(asyncSubmissions()).toHaveLength(0);
    // A new head replaces the failed record instead of refusing with "reconcile its outcome".
    const nextHead = "c".repeat(40);
    harness.fixture.snapshot.head.sha = nextHead;
    harness.fixture.submitBody = {
      status: "pending",
      details: { ...harness.fixture.submitBody.details, expected_head_sha: nextHead },
    };
    await expect(apply({ requireSha: nextHead })).resolves.toMatchObject({ status: "pending" });
    expect(asyncSubmissions()).toHaveLength(1);
  });

  it("tells the caller when a busy lock kept the failed response from being recorded", async () => {
    await cache();
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = {};
    harness.fixture.onSync = () => {
      writeFileSync(
        join(directory, "owner", "repo", "1", "merge-request.lock"),
        JSON.stringify({ pid: process.pid, token: "live" }),
      );
    };
    const result = await apply();
    expect(result).toMatchObject({ status: "failed", merge_route: "cached-method" });
    expect(result.details.message).toContain("could not be recorded");
    expect(result.details.message).toContain("If the original request record is still there");
    expect(result.details.message).toContain("`pr-shepherd admin clean pr 1 --merge-request`");
    await expect(readMergeRequest(key)).resolves.not.toHaveProperty("response");
  });

  it("names the admin clean recovery when an unknown outcome has no UUID", async () => {
    await cache();
    harness.fixture.syncStatus = 502;
    await expect(apply()).rejects.toMatchObject({ status: 502 });
    const repeat = await apply();
    expect(repeat).toMatchObject({ status: "failed", uncertain: true });
    expect(repeat.details.message).toContain("`pr-shepherd admin clean pr 1 --merge-request`");
    expect(repeat.details.message).toContain("checkout of owner/repo");
    expect(repeat.details.message).toContain("only after a person has confirmed on GitHub");
    // The named recovery removes every file that held the stuck state, so a new request goes out.
    const prDir = join(directory, "owner", "repo", "1");
    const names = (await readdir(prDir)).filter((name) => isMergeRequestFile(name));
    await removeMergeRequestUnderLock(directory, prDir, names);
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = mergedBody;
    await expect(apply()).resolves.toMatchObject({ status: "merged" });
    expect(syncRequests()).toHaveLength(2);
  });

  it("holds the request claim during the synchronous merge and settles it afterwards", async () => {
    await cache();
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = mergedBody;
    let claimed = false;
    harness.fixture.onSync = () => {
      claimed = existsSync(join(directory, "owner", "repo", "1", "merge-async.json"));
    };
    await apply();
    expect(claimed).toBe(true);
    await expect(readMergeRequest(key)).resolves.toBeNull();
  });

  it("keeps the claim, and blocks a duplicate, when the cached synchronous outcome is unknown", async () => {
    await cache();
    harness.fixture.syncStatus = 502;
    await expect(apply()).rejects.toMatchObject({ status: 502 });
    await expect(readMergeRequest(key)).resolves.not.toBeNull();
    await expect(apply()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(syncRequests()).toHaveLength(1);
  });

  it("drops the cache when the method is refused as not allowed", async () => {
    await cache();
    harness.fixture.syncStatus = 405;
    harness.fixture.syncBody = { message: "Squash merges are not allowed on this repository." };
    await expect(apply()).rejects.toMatchObject({ status: 405 });
    await expect(readRepoMergeMethod(key)).resolves.toBeNull();
  });

  it.each(["corrupt", '{"method":"octopus"}', '{"method":["squash"]}', "null"])(
    "ignores an unusable cache file (%s) and submits merge-async",
    async (content) => {
      await mkdir(join(directory, "owner", "repo"), { recursive: true });
      await writeFile(cachePath(), content);
      await expect(apply()).resolves.toMatchObject({ status: "pending" });
      expect(syncRequests()).toHaveLength(0);
    },
  );

  it("keeps the cache when the pull is merely not mergeable", async () => {
    await cache();
    harness.fixture.syncStatus = 405;
    harness.fixture.syncBody = { message: "Pull Request is not mergeable" };
    await expect(apply()).rejects.toMatchObject({ status: 405 });
    await expect(readRepoMergeMethod(key)).resolves.toMatchObject({ method: "squash" });
  });

  it("goes back to merge-async on a merge-queue repository", async () => {
    await cache();
    harness.fixture.rules = [{ type: "merge_queue" }];
    await expect(apply()).resolves.toMatchObject({ status: "pending" });
    expect(syncRequests()).toHaveLength(0);
    expect(asyncSubmissions()).toHaveLength(1);
  });

  it("is not used for direct_merge or merge_queue requests", async () => {
    await cache();
    await apply({ mergeAction: "direct_merge", mergeMethod: "squash" });
    expect(syncRequests()).toHaveLength(0);
    expect(asyncSubmissions()).toHaveLength(1);
  });
});
