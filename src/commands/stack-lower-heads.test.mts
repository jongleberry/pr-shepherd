import { describe, expect, it } from "vitest";
import { repo } from "../../test-helpers/github/rest-read.test-support.mts";
import {
  apply,
  certify,
  expectedStack,
  stackedServer,
  mutations,
} from "../../test-helpers/github/rest-stack-merge-readiness.test-support.mts";
import { formatApplyMergeResult } from "../cli/apply-merge-handler.mts";
import { readMergeRequest } from "../state/merge-request.mts";

describe("lower-layer heads at submission and resume", () => {
  // A clean submission makes 12 stack-list reads; the pre-submit check makes the last three.
  const PRE_SUBMIT_LIST_READ = 10;

  it("refuses to submit when a lower layer is pushed after validation", async () => {
    const fixture = await stackedServer();
    await certify([101, 102]);
    fixture.lowerReads = 0;
    // Reads 1-4 belong to validation; the fifth is the re-read right before submission.
    fixture.moveLowerAtRead = 5;
    const result = await apply();
    expect(result).toMatchObject({ status: "failed" });
    expect(result.details.message).toContain("#101 changed head after validation");
    expect(result.uncertain).toBeUndefined();
    expect(mutations()).toHaveLength(0);
  });

  it("refuses to submit when an unvalidated layer appears below the prefix", async () => {
    const fixture = await stackedServer();
    await certify([101, 102]);
    fixture.stackListReads = 0;
    fixture.mutateStackAtListRead = PRE_SUBMIT_LIST_READ;
    fixture.mutateStack = () => fixture.nativeStack?.pull_requests.unshift({ number: 100 });
    const result = await apply();
    expect(result).toMatchObject({ status: "failed" });
    expect(result.details.message).toContain("#100 were added after validation");
    expect(mutations()).toHaveLength(0);
  });

  it("refuses to submit when a validated layer left the stack before the claim", async () => {
    const fixture = await stackedServer();
    await certify([101, 102]);
    fixture.stackListReads = 0;
    fixture.mutateStackAtListRead = PRE_SUBMIT_LIST_READ;
    fixture.mutateStack = () => {
      fixture.nativeStack!.pull_requests = [{ number: 102 }];
    };
    const result = await apply();
    expect(result).toMatchObject({ status: "failed" });
    expect(result.details.message).toContain("#101 left the stack after validation");
    expect(mutations()).toHaveLength(0);
  });

  it("refuses to submit when the whole stack vanished before the claim", async () => {
    const fixture = await stackedServer();
    await certify([101, 102]);
    fixture.stackListReads = 0;
    fixture.mutateStackAtListRead = PRE_SUBMIT_LIST_READ;
    fixture.mutateStack = () => {
      fixture.nativeStack = null;
    };
    const result = await apply();
    expect(result).toMatchObject({ status: "failed" });
    expect(result.details.message).toContain("#101, #102 left the stack after validation");
    expect(mutations()).toHaveLength(0);
  });

  it("reports an unvalidated layer added below a pending request", async () => {
    const fixture = await stackedServer();
    await certify([101, 102]);
    await expect(apply()).resolves.toMatchObject({ status: "pending" });
    fixture.nativeStack?.pull_requests.unshift({ number: 100 });
    const resumed = await apply();
    expect(resumed).toMatchObject({ status: "pending", uncertain: true });
    expect(resumed.note).toContain("#100 were added after validation");
  });

  it("ignores a validated layer GitHub no longer lists on a pending resume", async () => {
    const fixture = await stackedServer();
    await certify([101, 102]);
    await expect(apply()).resolves.toMatchObject({ status: "pending" });
    fixture.nativeStack!.pull_requests = [{ number: 102 }];
    const resumed = await apply();
    expect(resumed.uncertain).toBeUndefined();
  });

  it("records nothing when the pre-submit re-read fails, so the same command can rerun and submit", async () => {
    const fixture = await stackedServer();
    await certify([101, 102]);
    fixture.lowerReads = 0;
    fixture.failLowerAtRead = 5;
    await expect(apply()).rejects.toThrow("could not be re-read");
    expect(mutations()).toHaveLength(0);
    expect(await readMergeRequest({ owner: repo.owner, repo: repo.name, pr: 102 })).toBeNull();
    await expect(apply()).resolves.toMatchObject({ status: "pending" });
    expect(mutations()).toHaveLength(1);
  });

  it("reports a pending request whose lower-layer re-read failed as uncertain", async () => {
    const fixture = await stackedServer();
    await certify([101, 102]);
    await expect(apply(expectedStack)).resolves.toMatchObject({ status: "pending" });
    fixture.lowerReads = 0;
    fixture.failLowerAtRead = 1;
    const resumed = await apply(expectedStack);
    expect(resumed).toMatchObject({ status: "pending", uncertain: true });
    expect(resumed.note).toContain("could not be re-read");
    expect(mutations()).toHaveLength(1);
  });

  it("reports a moved lower layer on resume for a request submitted without expectedStack", async () => {
    const fixture = await stackedServer();
    await certify([101, 102]);
    await expect(apply()).resolves.toMatchObject({ status: "pending" });
    fixture.lowerHeadSha = "f".repeat(40);
    const resumed = await apply();
    expect(resumed).toMatchObject({ status: "pending", uncertain: true });
    expect(resumed.note).toContain("#101 changed head after validation");
    expect(mutations()).toHaveLength(1);
  });

  it("keeps a plain pending result on resume when no lower layer moved", async () => {
    await stackedServer();
    await certify([101, 102]);
    await apply();
    const resumed = await apply();
    expect(resumed).toMatchObject({ status: "pending" });
    expect(resumed.uncertain).toBeUndefined();
  });

  it("leaves a merged predecessor GitHub still lists out of the unbound heads", async () => {
    const fixture = await stackedServer();
    fixture.bottomState = "closed";
    fixture.bottomMergedAt = "2026-12-10T00:00:00Z";
    fixture.upperBaseName = "main";
    await certify([102]);
    const result = await apply();
    expect(result).toMatchObject({ status: "pending" });
    expect(result).not.toHaveProperty("unbound_heads");
  });

  it("names the lower heads GitHub does not bind, on submission and on resume", async () => {
    await stackedServer();
    await certify([101, 102]);
    const unbound = [{ pr: 101, head_sha: expect.stringMatching(/^[0-9a-f]{40}$/) }];
    const submitted = await apply();
    expect(submitted).toMatchObject({ status: "pending", unbound_heads: unbound });
    expect(formatApplyMergeResult(submitted)).toMatch(
      /^unbound_heads: #101 [0-9a-f]{40} \(checked before submission; GitHub binds only #102's head/m,
    );
    await expect(apply()).resolves.toMatchObject({ unbound_heads: unbound });
  });

  it("reports a pending request whose lower layer moved since validation", async () => {
    const fixture = await stackedServer();
    await certify([101, 102]);
    await expect(apply(expectedStack)).resolves.toMatchObject({ status: "pending" });
    fixture.lowerHeadSha = "f".repeat(40);
    const resumed = await apply(expectedStack);
    expect(resumed).toMatchObject({ status: "pending", uncertain: true });
    expect(resumed.note).toContain("#101 changed head after validation");
    expect(mutations()).toHaveLength(1);
  });
});
