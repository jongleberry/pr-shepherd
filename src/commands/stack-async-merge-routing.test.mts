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
      details: { message: expect.stringContaining("could not verify native-stack membership") },
    });
    expect(mutations()).toHaveLength(1);
    await expect(
      readMergeRequest({ owner: repo.owner, repo: repo.name, pr: 102 }),
    ).resolves.toMatchObject({ uuid: original.details.uuid });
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
    fixture.nativeStack = structuredClone(stack);
    await certify([101, 102]);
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
