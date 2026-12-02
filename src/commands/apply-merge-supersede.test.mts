import { describe, expect, it } from "vitest";
import { key, input } from "../../test-helpers/github/merge-boundary-support.mts";
import { mergeHead } from "../../test-helpers/github/merge-wire.mts";
import { claimMergeRequest, readMergeRequest } from "../state/merge-request.mts";
import type { MergeRequestRecord } from "../state/merge-request.mts";
import { supersedeUnreadableDefault } from "./apply-merge-supersede.mts";

const retry = {
  requireSha: mergeHead,
  mergeAction: "direct_merge",
  mergeMethod: "squash",
} as const;
const unreadable = (startedAtUnix: number): MergeRequestRecord => ({
  version: 1,
  options: { requireSha: mergeHead, mergeAction: "default" },
  startedAtUnix,
  statusUnreadable: true,
});

describe("supersedeUnreadableDefault", () => {
  it("retires the unreadable default request for the named direct_merge retry", async () => {
    const existing = unreadable(1);
    await claimMergeRequest(key, existing);
    await expect(supersedeUnreadableDefault(key, existing, retry)).resolves.toBeNull();
    await expect(readMergeRequest(key)).resolves.toBeNull();
  });

  it("leaves a newer record another process wrote since it was read", async () => {
    await claimMergeRequest(key, unreadable(2));
    await expect(supersedeUnreadableDefault(key, unreadable(1), retry)).resolves.toEqual(
      unreadable(1),
    );
    await expect(readMergeRequest(key)).resolves.toEqual(unreadable(2));
  });

  it("keeps a request that does not qualify", async () => {
    const plain = { ...unreadable(1), statusUnreadable: undefined };
    await claimMergeRequest(key, plain);
    await expect(supersedeUnreadableDefault(key, plain, retry)).resolves.toBe(plain);
    await expect(supersedeUnreadableDefault(key, null, input)).resolves.toBeNull();
  });
});
