import * as fs from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { directory, key, input } from "../../test-helpers/github/merge-boundary-support.mts";
import {
  claimMergeRequest,
  readMergeRequest,
  writeMergeRequestStatus,
  type MergeRequestRecord,
} from "./merge-request.mts";
import { clearMergeRequestIf } from "./merge-request-clear.mts";

const record = (startedAtUnix: number): MergeRequestRecord => ({
  version: 1,
  options: input,
  startedAtUnix,
});
const prDirectory = () => join(directory, key.owner, key.repo, String(key.pr));

describe("clearMergeRequestIf", () => {
  it("removes the request it was given, with its status file", async () => {
    const mine = record(1);
    await claimMergeRequest(key, mine);
    await writeMergeRequestStatus(key, { ...mine, syncMergeSent: true });
    await expect(clearMergeRequestIf(key, mine)).resolves.toBe(true);
    await expect(readMergeRequest(key)).resolves.toBeNull();
    // A later request of the same generation must not inherit the old markers.
    await claimMergeRequest(key, mine);
    await expect(readMergeRequest(key)).resolves.toEqual(mine);
  });

  it("leaves a request another process recorded since, and leaves no other file", async () => {
    await claimMergeRequest(key, record(2));
    await expect(clearMergeRequestIf(key, record(1))).resolves.toBe(false);
    await expect(readMergeRequest(key)).resolves.toEqual(record(2));
    expect(await fs.readdir(prDirectory())).toEqual(["merge-async.json"]);
  });

  it("leaves nothing to remove when the request is already gone", async () => {
    await expect(clearMergeRequestIf(key, record(1))).resolves.toBe(false);
  });

  it("leaves a record it cannot read in place", async () => {
    await fs.mkdir(prDirectory(), { recursive: true });
    await fs.writeFile(join(prDirectory(), "merge-async.json"), "corrupt");
    await expect(clearMergeRequestIf(key, record(1))).resolves.toBe(false);
    await expect(fs.readFile(join(prDirectory(), "merge-async.json"), "utf8")).resolves.toBe(
      "corrupt",
    );
  });
});
