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
import { resolvePrStatePath } from "../state/base.mts";
import { readMergeRequest } from "../state/merge-request.mts";
import { writeQueueRemovalAcknowledgment } from "../state/queue-removal-ack.mts";

/**
 * A same-head request still recorded `pending` when `apply queue-removal` acknowledged its removal
 * (issue 993): GitHub may report it `enqueued` although the queue no longer holds it, so the first
 * `apply merge` must record that answer and replace it instead of replaying it.
 */
describe("a same-head pending request after an acknowledged queue removal", () => {
  it("replaces a request still recorded pending when its removal was acknowledged before the status was read (#993)", async () => {
    await apply();
    const record = (await readMergeRequest(key))!;
    expect(record.response?.status).toBe("pending");
    harness.fixture.pollBody = {
      status: "enqueued",
      details: { uuid: mergeUuid, expected_head_sha: input.requireSha },
    };
    await writeQueueRemovalAcknowledgment(key, {
      headSha: input.requireSha,
      queueCommitOid: "f".repeat(40),
      removedAtUnix: record.startedAtUnix + 1,
    });
    harness.fixture.submitBody = pendingMerge();
    await expect(apply()).resolves.toMatchObject({ status: "pending" });
    expect(submissions()).toHaveLength(2);
    expect(await readMergeRequest(key)).toMatchObject({ response: { status: "pending" } });
  });

  it("fails closed rather than replaying the stale enqueue when another run holds the lock (#993)", async () => {
    await apply();
    const record = (await readMergeRequest(key))!;
    harness.fixture.pollBody = {
      status: "enqueued",
      details: { uuid: mergeUuid, expected_head_sha: input.requireSha },
    };
    await writeQueueRemovalAcknowledgment(key, {
      headSha: input.requireSha,
      queueCommitOid: "f".repeat(40),
      removedAtUnix: record.startedAtUnix + 1,
    });
    await writeFile(
      resolvePrStatePath(key, "merge-request.lock"),
      JSON.stringify({ pid: process.pid, token: "held" }),
    );
    const result = await apply();
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain("could not be recorded as finished");
    expect(submissions()).toHaveLength(1);
    expect((await readMergeRequest(key))?.response?.status).toBe("pending");
  });

  it("keeps resuming a same-head pending request after an acknowledged removal while GitHub still reports it pending", async () => {
    await apply();
    const record = (await readMergeRequest(key))!;
    await writeQueueRemovalAcknowledgment(key, {
      headSha: input.requireSha,
      queueCommitOid: "f".repeat(40),
      removedAtUnix: record.startedAtUnix + 1,
    });
    await expect(apply()).resolves.toMatchObject({ status: "pending" });
    expect(submissions()).toHaveLength(1);
  });
});
