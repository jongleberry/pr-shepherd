import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  directory,
  harness,
  input,
  key,
} from "../../test-helpers/github/merge-boundary-support.mts";
import { mergeHead, mergeUuid } from "../../test-helpers/github/merge-wire.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import { readMergeRequest } from "../state/merge-request.mts";
import { runApplyMerge } from "./apply-merge.mts";

const applyDefault = () =>
  runWithGithubTransport("rest", () =>
    runApplyMerge({ ...input, mergeAction: "default", mergeMethod: undefined }),
  );
const retry = () =>
  runWithGithubTransport("rest", () =>
    runApplyMerge({ ...input, mergeAction: "direct_merge", mergeMethod: "squash" }),
  );
const asyncSubmissions = () =>
  harness.wire.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/merge-async"));
const lockFile = () => join(directory, key.owner, key.repo, String(key.pr), "merge-request.lock");

/** Records a `default` request whose status read was refused and could not be routed. */
async function unreadableDefault() {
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
  harness.fixture.pollBody = harness.fixture.submitBody;
  await applyDefault();
  harness.fixture.pollStatus = 403;
  await expect(applyDefault()).resolves.toMatchObject({ status: "failed", uncertain: true });
  await expect(readMergeRequest(key)).resolves.toMatchObject({ statusUnreadable: true });
}

describe("superseding an unreadable default request", () => {
  it("records the superseded UUID on the successor and names it", async () => {
    await unreadableDefault();
    harness.fixture.submitBody = {
      ...harness.fixture.submitBody,
      details: {
        ...harness.fixture.submitBody.details,
        merge_action: "direct_merge",
        merge_method: "squash",
        uuid: "11111111-2222-4333-8444-555555555555",
      },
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
    await unreadableDefault();
    harness.fixture.pollStatus = 200;
    await expect(applyDefault()).resolves.toMatchObject({ status: "pending" });
    await expect(readMergeRequest(key)).resolves.not.toHaveProperty("statusUnreadable");
    await expect(retry()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(asyncSubmissions()).toHaveLength(1);
  });
});

describe("a readable status whose record update finds the lock busy", () => {
  it("reports uncertain instead of a pending result that the marker contradicts", async () => {
    await unreadableDefault();
    writeFileSync(lockFile(), JSON.stringify({ pid: process.pid, token: "other-run" }));
    harness.fixture.pollStatus = 200;
    const busy = await applyDefault();
    expect(busy).toMatchObject({ status: "failed", uncertain: true });
    expect(busy.details.message).toContain("was not recorded");
    rmSync(lockFile());
    await expect(applyDefault()).resolves.toMatchObject({ status: "pending" });
    await expect(readMergeRequest(key)).resolves.not.toHaveProperty("statusUnreadable");
  });
});

describe("a synchronous fallback sent for a request marked unreadable", () => {
  it("is not superseded by the direct_merge retry while its outcome is unknown", async () => {
    await unreadableDefault();
    // The settings now allow one method, so the next refused read routes the fallback.
    harness.fixture.repoSettings = { allow_merge_commit: false, allow_squash_merge: true };
    harness.fixture.syncStatus = 502;
    await expect(applyDefault()).rejects.toMatchObject({ status: 502 });
    const sent = await readMergeRequest(key);
    expect(sent).toMatchObject({ syncMergeSent: true });
    expect(sent).not.toHaveProperty("statusUnreadable");
    await expect(retry()).resolves.toMatchObject({ status: "failed", uncertain: true });
    expect(asyncSubmissions()).toHaveLength(1);
  });
});
