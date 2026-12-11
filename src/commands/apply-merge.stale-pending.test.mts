import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  apply,
  harness,
  input,
  key,
  submissions,
} from "../../test-helpers/github/merge-boundary-support.mts";
import { mergeUuid, pendingMerge } from "../../test-helpers/github/merge-wire.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import { resolvePrStatePath } from "../state/base.mts";
import {
  readMergeRequest,
  writeMergeRequest,
  writeMergeRequestStatus,
} from "../state/merge-request.mts";
import { runApplyMerge } from "./apply-merge.mts";

const nextHead = "c".repeat(40);
const applyNext = () =>
  runWithGithubTransport("rest", () => runApplyMerge({ ...input, requireSha: nextHead }));
function moveHead() {
  harness.fixture.snapshot.head.sha = nextHead;
  harness.fixture.submitBody = pendingMerge();
  harness.fixture.submitBody.details.expected_head_sha = nextHead;
}

describe("a pending request recorded for an older head", () => {
  it("is retired once GitHub reports it finished, and a fresh request is submitted", async () => {
    await apply();
    harness.fixture.pollBody = {
      status: "enqueued",
      details: { uuid: mergeUuid, expected_head_sha: input.requireSha },
    };
    moveHead();
    await expect(applyNext()).resolves.toMatchObject({ status: "pending" });
    expect(submissions()).toHaveLength(2);
    expect(submissions()[1]?.body["sha"]).toBe(nextHead);
    expect(await readMergeRequest(key)).toMatchObject({ options: { requireSha: nextHead } });
  });

  it("fails closed on the same head while the request is pending", async () => {
    await apply();
    harness.fixture.pollBody = {
      status: "enqueued",
      details: { uuid: mergeUuid, expected_head_sha: input.requireSha },
    };
    await expect(apply()).resolves.toMatchObject({ status: "enqueued" });
    expect(submissions()).toHaveLength(1);
  });

  it("fails closed and explains the rerun and cleanup advice while the old request is still pending", async () => {
    await apply();
    moveHead();
    const result = await applyNext();
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain("is still pending");
    expect(result.details.message).toContain(`UUID ${mergeUuid}, head ${input.requireSha}`);
    expect(result.details.message).toContain("Rerun this same command later");
    expect(result.details.message).toContain("pr-shepherd admin clean pr 1");
    expect(result.details.message).not.toContain("--require-sha");
    expect(submissions()).toHaveLength(1);
    expect((await readMergeRequest(key))?.options.requireSha).toBe(input.requireSha);
  });

  it.each([403, 404])(
    "is superseded on a standalone PR when its status answers %i, keeping its UUID on record",
    async (pollStatus) => {
      await apply();
      harness.fixture.pollStatus = pollStatus;
      moveHead();
      const result = await applyNext();
      expect(result).toMatchObject({ status: "pending" });
      expect(result.note).toContain(`Superseded the unreadable request ${mergeUuid}`);
      expect(submissions()).toHaveLength(2);
      expect(submissions()[1]?.body["sha"]).toBe(nextHead);
      expect(await readMergeRequest(key)).toMatchObject({
        options: { requireSha: nextHead },
        supersededUuid: mergeUuid,
      });
    },
  );

  it("puts the old request back on record when GitHub answers the replacement with it, still pending", async () => {
    await apply();
    harness.fixture.pollStatus = 403;
    harness.fixture.snapshot.head.sha = nextHead;
    harness.fixture.submitStatus = 409;
    harness.fixture.submitBody = pendingMerge();
    const result = await applyNext();
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain("is still pending");
    expect(await readMergeRequest(key)).toMatchObject({
      uuid: mergeUuid,
      options: { requireSha: input.requireSha },
      response: { status: "pending" },
    });
    // The old request fails once its status is readable; the next run submits for the new head.
    harness.fixture.pollStatus = 200;
    harness.fixture.pollBody = {
      status: "failed",
      details: { uuid: mergeUuid, expected_head_sha: input.requireSha },
    };
    moveHead();
    harness.fixture.submitStatus = 202;
    await expect(applyNext()).resolves.toMatchObject({ status: "pending" });
    expect(submissions()).toHaveLength(3);
    expect(submissions()[2]?.body["sha"]).toBe(nextHead);
  });

  it("fails closed with an unreadable status when the PR belongs to a native stack", async () => {
    await apply();
    harness.fixture.pollStatus = 404;
    harness.fixture.stack = {
      number: 7,
      node_id: "S_7",
      base: { ref: "main" },
      pull_requests: [{ number: 1 }, { number: 2 }],
    };
    moveHead();
    await expect(applyNext()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(submissions()).toHaveLength(1);
    expect((await readMergeRequest(key))?.options.requireSha).toBe(input.requireSha);
  });

  it("fails closed with an unreadable status when the request was recorded with a stack baseline", async () => {
    await apply();
    const recorded = (await readMergeRequest(key))!;
    const withBaseline = { ...recorded, stackHeads: [{ pr: 1, headRefOid: input.requireSha }] };
    await writeMergeRequest(key, withBaseline);
    await writeMergeRequestStatus(key, withBaseline);
    harness.fixture.pollStatus = 404;
    moveHead();
    const result = await applyNext();
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain("unreadable status");
    expect(submissions()).toHaveLength(1);
  });

  it("fails closed when the reported status belongs to another request", async () => {
    await apply();
    harness.fixture.pollBody = {
      status: "enqueued",
      details: { uuid: "11111111-1111-4111-8111-111111111111" },
    };
    moveHead();
    await expect(applyNext()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(submissions()).toHaveLength(1);
  });

  it("fails closed when the old request's head differs from the status it reports", async () => {
    await apply();
    harness.fixture.pollBody = {
      status: "enqueued",
      details: { uuid: mergeUuid, expected_head_sha: "d".repeat(40) },
    };
    moveHead();
    await expect(applyNext()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(submissions()).toHaveLength(1);
  });

  it("rethrows a status read failure that is not a refused or expired UUID", async () => {
    await apply();
    harness.fixture.pollStatus = 400;
    moveHead();
    await expect(applyNext()).rejects.toMatchObject({ status: 400 });
    expect(submissions()).toHaveLength(1);
  });

  it("fails closed when another run holds the lock, so the finished status cannot be recorded", async () => {
    await apply();
    harness.fixture.pollBody = {
      status: "enqueued",
      details: { uuid: mergeUuid, expected_head_sha: input.requireSha },
    };
    await writeFile(
      resolvePrStatePath(key, "merge-request.lock"),
      JSON.stringify({ pid: process.pid, token: "held" }),
    );
    moveHead();
    const result = await applyNext();
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain("could not be recorded as finished");
    expect(submissions()).toHaveLength(1);
  });
});
