import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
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
    const applyDefault = () =>
      runWithGithubTransport("rest", () =>
        runApplyMerge({ ...input, mergeAction: "default", mergeMethod: undefined }),
      );
    await applyDefault();
    const record = (await readMergeRequest(key))!;
    // Another resumer reads a newer, readable status while this one is refused.
    const readable = {
      ...record,
      response: { ...record.response!, details: { ...record.response!.details, readAgain: true } },
    };
    harness.fixture.onPoll = () =>
      writeFileSync(mergeRequestStatusPath(key, record), JSON.stringify(readable));
    harness.fixture.pollStatus = 403;
    await expect(applyDefault()).resolves.toMatchObject({ status: "failed", uncertain: true });
    await expect(readMergeRequest(key)).resolves.toEqual(readable);
  });
});
