import { describe, expect, it } from "vitest";
import { repo } from "../../test-helpers/github/rest-read.test-support.mts";
import {
  certify,
  apply,
  expectedStack,
  lowerSha,
  stackedServer,
  mutations,
} from "../../test-helpers/github/rest-stack-merge-readiness.test-support.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import type { RestMergeStackGuard } from "../github/rest-merge.mts";
import {
  readMergeRequest,
  writeMergeRequest,
  writeMergeRequestStatus,
  type MergeRequestRecord,
} from "../state/merge-request.mts";
import { runApplyMerge } from "./apply-merge.mts";

const key = { owner: repo.owner, repo: repo.name, pr: 102 };
const nextHead = "e".repeat(40);
/** The UUID the stacked fixture answers the first submission with. */
const stackMergeUuid = "630b9d5e-3f2a-4f7e-8b0c-2d5f9a8c1e42";
const nextUuid = "2b4e33de-7fa0-40b0-ab7e-d902d59f5068";

const applyNext = (guard: RestMergeStackGuard) =>
  runWithGithubTransport("rest", () =>
    runApplyMerge({
      prNumber: 102,
      targetRepository: repo,
      requireSha: nextHead,
      mergeAction: "direct_merge",
      mergeMethod: "squash",
      expectedStack: guard,
    }),
  );

/** The top layer's head moved after its stack request was sent, and that request reads 403/404. */
let fixture: Awaited<ReturnType<typeof stackedServer>>;
async function movedTopLayer(status: number, lowerMerged: boolean, certifyNew = true) {
  fixture = await stackedServer();
  await certify([101, 102]);
  await expect(apply(expectedStack)).resolves.toMatchObject({ status: "pending" });
  if (lowerMerged) {
    fixture.bottomState = "closed";
    fixture.bottomMergedAt = "2026-12-12T20:40:00Z";
    fixture.upperBaseName = "main";
  }
  fixture.upperHeadSha = nextHead;
  fixture.mergeStatus = status;
  fixture.submitted = { uuid: nextUuid, expected_head_sha: nextHead };
  if (certifyNew) await certify(lowerMerged ? [102] : [101, 102]);
  const upperBase = lowerMerged ? "main" : "user-model";
  return {
    number: 42,
    baseRefName: "main",
    prefix: [
      { pr: 101, headRefName: "user-model", headRefOid: lowerSha, baseRefName: "main" },
      { pr: 102, headRefName: "user-api", headRefOid: nextHead, baseRefName: upperBase },
    ],
  } satisfies RestMergeStackGuard;
}

describe("an unreadable stack request recorded for an older head", () => {
  it.each([403, 404])(
    "is superseded once every lower layer is merged (status %i)",
    async (status) => {
      const guard = await movedTopLayer(status, true);
      const result = await applyNext(guard);
      expect(result).toMatchObject({ status: "pending" });
      expect(result.note).toContain(`Superseded the unreadable request ${stackMergeUuid}`);
      expect(mutations()).toHaveLength(2);
      expect(mutations()[1]?.body).toMatchObject({ sha: nextHead });
      await expect(readMergeRequest(key)).resolves.toMatchObject({
        uuid: nextUuid,
        supersededUuid: stackMergeUuid,
        options: { requireSha: nextHead },
        stackHeads: [
          { pr: 101, headRefOid: lowerSha, merged: true },
          { pr: 102, headRefOid: nextHead },
        ],
      });
    },
  );

  it("keeps the stale refusal when stack validation refuses the new request", async () => {
    const guard = await movedTopLayer(404, true);
    // A guard printed before GitHub retargeted the layer no longer matches the stack.
    const stale = {
      ...guard,
      prefix: [guard.prefix[0]!, { ...guard.prefix[1]!, baseRefName: "user-model" }],
    };
    const result = await applyNext(stale);
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain("has an unreadable status");
    expect(mutations()).toHaveLength(1);
  });

  it("stops with the read failure when a READY receipt cannot be verified", async () => {
    const guard = await movedTopLayer(404, true, false);
    await expect(applyNext(guard)).rejects.toThrow(/could not be verified/);
    expect(mutations()).toHaveLength(1);
  });

  it("stops with the lookup's own error when the stack cannot be read", async () => {
    const guard = await movedTopLayer(404, true);
    fixture.stackListStatus = 403;
    await expect(applyNext(guard)).rejects.toMatchObject({ status: 403 });
    expect(mutations()).toHaveLength(1);
  });

  it("stays blocking while a lower layer it could still merge is open", async () => {
    const guard = await movedTopLayer(404, false);
    const result = await applyNext(guard);
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result.details.message).toContain(`UUID ${stackMergeUuid}`);
    expect(result.details.message).toContain("has an unreadable status");
    expect(mutations()).toHaveLength(1);
    await expect(readMergeRequest(key)).resolves.toMatchObject({ uuid: stackMergeUuid });
  });

  it.each([
    [
      "recorded no stack baseline or guard",
      (old: MergeRequestRecord) => {
        const { stackHeads: _heads, ...rest } = old;
        const { expectedStack: _guard, ...options } = old.options;
        return { ...rest, options };
      },
    ],
    [
      "recorded a lower layer the stack no longer lists",
      (old: MergeRequestRecord) => ({
        ...old,
        stackHeads: [{ pr: 100, headRefOid: lowerSha }, ...(old.stackHeads ?? [])],
      }),
    ],
  ])("stays blocking when the old request %s", async (_name, rewrite) => {
    const guard = await movedTopLayer(404, true);
    const old = rewrite((await readMergeRequest(key))!);
    await writeMergeRequest(key, old);
    await writeMergeRequestStatus(key, old);
    const result = await applyNext(guard);
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(mutations()).toHaveLength(1);
    await expect(readMergeRequest(key)).resolves.toMatchObject({ uuid: stackMergeUuid });
  });
});
