import { describe, expect, it } from "vitest";
import { repo } from "../../test-helpers/github/rest-read.test-support.mts";
import {
  apply,
  certify,
  stack,
  stackedServer,
  mutations,
} from "../../test-helpers/github/rest-stack-merge-readiness.test-support.mts";
import { readMergeRequest } from "../state/merge-request.mts";
import { writeRepoMergeMethod } from "../state/merge-method-cache.mts";

describe("asynchronous merge routing for a detected stack", () => {
  it("reports unreadable stack membership and preserves the original UUID", async () => {
    const fixture = await stackedServer();
    fixture.nativeStack = null;
    const original = await apply();
    expect(original.status).toBe("pending");
    fixture.mergeStatus = 403;
    fixture.stackListStatus = 403;
    await expect(apply()).resolves.toMatchObject({
      status: "failed",
      uncertain: true,
      details: {
        message: expect.stringMatching(
          /\(403\)\..*could not verify native-stack membership: the stack lookup returned HTTP 403\. Check REST stack-read access/,
        ),
      },
    });
    expect(mutations()).toHaveLength(1);
    await expect(
      readMergeRequest({ owner: repo.owner, repo: repo.name, pr: 102 }),
    ).resolves.toMatchObject({ uuid: original.details.uuid });
  });

  it("reports the stack lookup's own failure apart from the merge-status read", async () => {
    const fixture = await stackedServer();
    fixture.nativeStack = null;
    const original = await apply();
    fixture.mergeStatus = 404;
    fixture.stackListStatus = 502;
    const result = await apply();
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain("unavailable (404)");
    expect(result.details.message).toContain(
      "the stack lookup returned HTTP 502. Retry the same command.",
    );
    expect(result.details.message).not.toContain("stack-read access");
    await expect(
      readMergeRequest({ owner: repo.owner, repo: repo.name, pr: 102 }),
    ).resolves.toMatchObject({ uuid: original.details.uuid });
  });

  it("sends no synchronous merge when the PR joins a stack while the method resolves", async () => {
    const fixture = await stackedServer(true);
    fixture.nativeStack = null;
    const original = await apply(undefined, "default");
    expect(original.status).toBe("pending");
    fixture.mergeStatus = 403;
    // The first resume check sees no stack; the PR joins while the method resolves.
    fixture.stackChange = "join-on-settings";
    await expect(apply(undefined, "default")).resolves.toMatchObject({
      status: "failed",
      uncertain: true,
    });
    expect(mutations().map(({ path }) => path.split("/").at(-1))).toEqual(["merge-async"]);
    await expect(
      readMergeRequest({ owner: repo.owner, repo: repo.name, pr: 102 }),
    ).resolves.toMatchObject({ uuid: original.details.uuid });
  });

  it("keeps the original UUID when GitHub refuses the fallback for a newly stacked PR", async () => {
    const fixture = await stackedServer(true);
    fixture.nativeStack = null;
    const original = await apply(undefined, "default");
    fixture.mergeStatus = 403;
    fixture.stackChange = "join-on-sync-merge";
    await expect(apply(undefined, "default")).resolves.toMatchObject({
      status: "failed",
      uncertain: true,
      details: {
        message: expect.stringContaining(
          "GitHub refused the synchronous fallback (HTTP 405: Pull request in a stack must be merged asynchronously), so the original request's UUID was kept.",
        ),
      },
    });
    const kept = await readMergeRequest({ owner: repo.owner, repo: repo.name, pr: 102 });
    expect(kept).toMatchObject({ uuid: original.details.uuid });
    expect(kept?.syncMergeSent).toBeUndefined();
    // The rerun sees the stack and sends nothing further.
    await expect(apply(undefined, "default")).resolves.toMatchObject({
      status: "failed",
      uncertain: true,
    });
    expect(mutations().map(({ path }) => path.split("/").at(-1))).toEqual(["merge-async", "merge"]);
  });

  it("still falls back synchronously for a standalone PR", async () => {
    const fixture = await stackedServer(true);
    fixture.nativeStack = null;
    await apply(undefined, "default");
    fixture.mergeStatus = 403;
    await expect(apply(undefined, "default")).resolves.toMatchObject({ status: "merged" });
    expect(mutations().map(({ path }) => path.split("/").at(-1))).toEqual(["merge-async", "merge"]);
  });

  it("refuses to supersede an unreadable request after its PR joined a stack", async () => {
    const fixture = await stackedServer(true);
    fixture.allowMergeCommit = true;
    fixture.nativeStack = null;
    await expect(apply(undefined, "default")).resolves.toMatchObject({ status: "pending" });
    fixture.mergeStatus = 403;
    await expect(apply(undefined, "default")).resolves.toMatchObject({
      status: "failed",
      uncertain: true,
      details: { message: expect.stringContaining("retry with one of") },
    });
    // No READY receipts: membership alone decides the refusal.
    fixture.nativeStack = structuredClone(stack);
    await expect(apply()).resolves.toMatchObject({
      status: "failed",
      uncertain: true,
      details: { message: expect.stringContaining("belongs to a native stack") },
    });
    expect(mutations()).toHaveLength(1);
  });

  it("checks current membership when the persisted request has no stack baseline", async () => {
    const fixture = await stackedServer();
    fixture.nativeStack = null;
    await expect(apply()).resolves.toMatchObject({ status: "pending" });
    fixture.nativeStack = structuredClone(stack);
    fixture.mergeStatus = 404;
    await expect(apply()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(mutations().map(({ path }) => path.split("/").at(-1))).toEqual(["merge-async"]);
  });

  it("submits a default request asynchronously even with a cached repository method", async () => {
    await stackedServer(true);
    await certify([101, 102]);
    await writeRepoMergeMethod(
      { owner: repo.owner, repo: repo.name },
      { method: "squash", reason: "merge-async-status-403", recordedAt: 1 },
    );
    await expect(apply(undefined, "default")).resolves.toMatchObject({ status: "pending" });
    expect(mutations().map(({ path }) => path.split("/").at(-1))).toEqual(["merge-async"]);
  });

  it.each(["direct_merge", "default"] as const)(
    "preserves the %s request when its status is unreadable",
    async (mergeAction) => {
      const fixture = await stackedServer(mergeAction === "default");
      await certify([101, 102]);
      const initial = await apply(undefined, mergeAction);
      expect(initial.status).toBe("pending");
      fixture.nativeStack = null;
      fixture.mergeStatus = 403;
      await expect(apply(undefined, mergeAction)).resolves.toMatchObject({
        status: "failed",
        uncertain: true,
      });
      expect(mutations().map(({ path }) => path.split("/").at(-1))).toEqual(["merge-async"]);
      await expect(
        readMergeRequest({ owner: repo.owner, repo: repo.name, pr: 102 }),
      ).resolves.toMatchObject({ uuid: initial.details.uuid });
    },
  );
});
