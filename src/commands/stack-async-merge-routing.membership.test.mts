import { describe, expect, it } from "vitest";
import { repo } from "../../test-helpers/github/rest-read.test-support.mts";
import {
  apply,
  certify,
  expectedStack,
  stack,
  stackedServer,
  mutations,
} from "../../test-helpers/github/rest-stack-merge-readiness.test-support.mts";
import { readMergeRequest, writeMergeRequest } from "../state/merge-request.mts";
import { readRepoMergeMethod, writeRepoMergeMethod } from "../state/merge-method-cache.mts";

const key = { owner: repo.owner, repo: repo.name, pr: 102 };

describe("native-stack membership that changes between checks", () => {
  it("stops a replacement with the lookup's error when membership cannot be read", async () => {
    const fixture = await stackedServer(true);
    fixture.allowMergeCommit = true;
    fixture.nativeStack = null;
    await expect(apply(undefined, "default")).resolves.toMatchObject({ status: "pending" });
    fixture.mergeStatus = 403;
    await expect(apply(undefined, "default")).resolves.toMatchObject({ uncertain: true });
    fixture.stackListStatus = 403;
    await expect(apply()).rejects.toThrow(/reconcile the persisted request/);
    expect(mutations()).toHaveLength(1);
  });

  it("submits asynchronously when the PR joins a stack while the cached method resolves", async () => {
    const fixture = await stackedServer(true);
    await certify([101, 102]);
    fixture.nativeStack = null;
    await writeRepoMergeMethod(
      { owner: repo.owner, repo: repo.name },
      { method: "squash", reason: "merge-async-status-403", recordedAt: 1 },
    );
    fixture.stackChange = "join-on-settings";
    await expect(apply(undefined, "default")).resolves.toMatchObject({ status: "pending" });
    expect(mutations().map(({ path }) => path.split("/").at(-1))).toEqual(["merge-async"]);
    await expect(readMergeRequest(key)).resolves.toHaveProperty("stackHeads");
  });

  it("leaves no claim when GitHub refuses a cached merge after a late stack join", async () => {
    const fixture = await stackedServer(true);
    await certify([101, 102]);
    fixture.nativeStack = null;
    await writeRepoMergeMethod(
      { owner: repo.owner, repo: repo.name },
      { method: "squash", reason: "merge-async-status-403", recordedAt: 1 },
    );
    fixture.stackChange = "join-on-sync-merge";
    await expect(apply(undefined, "default")).rejects.toMatchObject({ status: 405 });
    await expect(readMergeRequest(key)).resolves.toBeNull();
    await expect(apply(undefined, "default")).resolves.toMatchObject({ status: "pending" });
    expect(mutations().map(({ path }) => path.split("/").at(-1))).toEqual(["merge", "merge-async"]);
  });

  it("caches no method for a default request whose PR is stacked when it resumes", async () => {
    const fixture = await stackedServer(true);
    fixture.nativeStack = null;
    await expect(apply(undefined, "default")).resolves.toMatchObject({ status: "pending" });
    fixture.nativeStack = structuredClone(stack);
    fixture.mergeStatus = 403;
    await expect(apply(undefined, "default")).resolves.toMatchObject({ uncertain: true });
    await expect(readRepoMergeMethod({ owner: repo.owner, repo: repo.name })).resolves.toBeNull();
    expect(mutations().map(({ path }) => path.split("/").at(-1))).toEqual(["merge-async"]);
  });

  it("submits nothing when a PR joins a stack without READY receipts while the cached method resolves", async () => {
    const fixture = await stackedServer(true);
    fixture.nativeStack = null;
    await writeRepoMergeMethod(
      { owner: repo.owner, repo: repo.name },
      { method: "squash", reason: "merge-async-status-403", recordedAt: 1 },
    );
    fixture.stackChange = "join-on-settings";
    await expect(apply(undefined, "default")).rejects.toThrow(/READY receipt/);
    expect(mutations()).toEqual([]);
    await expect(readMergeRequest(key)).resolves.toBeNull();
  });

  it("submits nothing when the cached-route recheck cannot read stack membership", async () => {
    const fixture = await stackedServer(true);
    fixture.nativeStack = null;
    await writeRepoMergeMethod(
      { owner: repo.owner, repo: repo.name },
      { method: "squash", reason: "merge-async-status-403", recordedAt: 1 },
    );
    fixture.stackChange = "deny-on-settings";
    await expect(apply(undefined, "default")).rejects.toMatchObject({ status: 403, exitCode: 77 });
    expect(mutations()).toEqual([]);
    await expect(readMergeRequest(key)).resolves.toBeNull();
  });

  it("caches no method when the PR joins a stack while a resumed request resolves it", async () => {
    const fixture = await stackedServer(true);
    fixture.nativeStack = null;
    await expect(apply(undefined, "default")).resolves.toMatchObject({ status: "pending" });
    fixture.mergeStatus = 403;
    fixture.stackChange = "join-on-settings";
    await expect(apply(undefined, "default")).resolves.toMatchObject({ uncertain: true });
    await expect(readRepoMergeMethod({ owner: repo.owner, repo: repo.name })).resolves.toBeNull();
    expect(mutations().map(({ path }) => path.split("/").at(-1))).toEqual(["merge-async"]);
  });

  it("checks lower layers against the guard's prefix for a record without a baseline", async () => {
    const fixture = await stackedServer();
    await certify([101, 102]);
    await expect(apply(expectedStack)).resolves.toMatchObject({ status: "pending" });
    // A record written before the baseline was kept.
    const { stackHeads: _baseline, ...older } = (await readMergeRequest(key))!;
    await writeMergeRequest(key, older);
    fixture.lowerHeadSha = "f".repeat(40);
    await expect(apply(expectedStack)).resolves.toMatchObject({
      status: "pending",
      uncertain: true,
      note: expect.stringContaining("101"),
    });
  });
});
