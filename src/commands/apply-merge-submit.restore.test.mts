import { describe, expect, it } from "vitest";
import { harness, input, key } from "../../test-helpers/github/merge-boundary-support.mts";
import { mergeHead, mergeUuid, pendingMerge } from "../../test-helpers/github/merge-wire.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import type { RestMergeOptions } from "../github/rest-merge.mts";
import {
  claimMergeRequest,
  readMergeRequest,
  type MergeRequestRecord,
} from "../state/merge-request.mts";
import { mergeResultFactory } from "./apply-merge-output.mts";
import { submitClaimedRequest } from "./apply-merge-submit.mts";

const nextHead = "c".repeat(40);
const lower = [{ pr: 7, headRefOid: "d".repeat(40) }];

describe("a superseded request GitHub answers with", () => {
  it("goes back on record with the stack layers the replacement validated", async () => {
    const repo = input.targetRepository;
    const options: RestMergeOptions = { ...input, requireSha: nextHead };
    const record: MergeRequestRecord = {
      version: 1,
      options,
      startedAtUnix: 1,
      claimId: "11111111-1111-4111-8111-111111111111",
      supersededUuid: mergeUuid,
      stackHeads: [...lower, { pr: 1, headRefOid: nextHead }],
    };
    await claimMergeRequest(key, record);
    harness.fixture.submitStatus = 409;
    harness.fixture.submitBody = pendingMerge();
    const result = await runWithGithubTransport("rest", () =>
      submitClaimedRequest({
        repo,
        pr: 1,
        key,
        record,
        options,
        factory: mergeResultFactory(1, repo, options),
      }),
    );
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    await expect(readMergeRequest(key)).resolves.toMatchObject({
      uuid: mergeUuid,
      options: { requireSha: mergeHead },
      stackHeads: [...lower, { pr: 1, headRefOid: mergeHead }],
    });
  });
});
