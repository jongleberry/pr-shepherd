import { describe, expect, it } from "vitest";
import { key, input } from "../../test-helpers/github/merge-boundary-support.mts";
import {
  claimMergeRequest,
  clearMergeRequestIf,
  readMergeRequest,
  type MergeRequestRecord,
} from "./merge-request.mts";

const record = (startedAtUnix: number): MergeRequestRecord => ({
  version: 1,
  options: input,
  startedAtUnix,
});

describe("clearMergeRequestIf", () => {
  it("removes the request it was given", async () => {
    const mine = record(1);
    await claimMergeRequest(key, mine);
    await expect(clearMergeRequestIf(key, mine)).resolves.toBe(true);
    await expect(readMergeRequest(key)).resolves.toBeNull();
  });

  it("leaves a request another process recorded since", async () => {
    await claimMergeRequest(key, record(2));
    await expect(clearMergeRequestIf(key, record(1))).resolves.toBe(false);
    await expect(readMergeRequest(key)).resolves.toEqual(record(2));
  });

  it("leaves nothing to remove when the request is already gone", async () => {
    await expect(clearMergeRequestIf(key, record(1))).resolves.toBe(false);
  });
});
