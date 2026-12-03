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

const key = { owner: repo.owner, repo: repo.name, pr: 102 };

describe("native-stack membership that changes between checks", () => {
  it("refuses to supersede when the PR joins a stack after the first membership check", async () => {
    const fixture = await stackedServer(true);
    await certify([101, 102]);
    fixture.allowMergeCommit = true;
    fixture.nativeStack = null;
    await expect(apply(undefined, "default")).resolves.toMatchObject({ status: "pending" });
    fixture.mergeStatus = 403;
    await expect(apply(undefined, "default")).resolves.toMatchObject({ uncertain: true });
    // The supersede check sees no stack; validation's read sees the PR joined.
    fixture.mutateStackAtListRead = fixture.stackListReads + 2;
    fixture.mutateStack = () => {
      fixture.nativeStack = structuredClone(stack);
    };
    await expect(apply()).resolves.toMatchObject({
      status: "failed",
      uncertain: true,
      details: { message: expect.stringContaining("belongs to a native stack") },
    });
    expect(mutations()).toHaveLength(1);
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
