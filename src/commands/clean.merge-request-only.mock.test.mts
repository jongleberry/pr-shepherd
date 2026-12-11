import { describe, it, expect } from "vitest";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  registerHooks,
  stateDir as stateDirRef,
  seedPrDir,
} from "../../test-helpers/commands/clean.test-support.mts";
import {
  claimMergeRequest,
  writeMergeRequestStatus,
  type MergeRequestRecord,
} from "../state/merge-request.mts";
import { withMergeRequestLock } from "../state/merge-request-lock.mts";
import { runClean } from "./clean.mts";

registerHooks();

const sd = () => stateDirRef as unknown as string;
const key = { owner: "acme", repo: "widgets", pr: 42 };
const record: MergeRequestRecord = {
  version: 1,
  options: { requireSha: "a".repeat(40), mergeAction: "direct_merge", mergeMethod: "squash" },
  startedAtUnix: 1,
};

/** A PR directory with seen markers, a READY receipt, and a merge request record with its status. */
async function seed(): Promise<string> {
  const dir = await seedPrDir(sd(), 42);
  await writeFile(join(dir, "ready-receipt.json"), "{}");
  await claimMergeRequest(key, record);
  await writeMergeRequestStatus(key, record);
  return dir;
}

const mergeFiles = async (dir: string) =>
  (await readdir(dir)).filter((name) => name.startsWith("merge-async"));

describe("clean pr --merge-request (issue 955)", () => {
  it("removes only the merge request files and keeps the READY receipt", async () => {
    const dir = await seed();
    expect(await mergeFiles(dir)).toHaveLength(2);

    const result = await runClean({ variant: "pr", value: "42", mergeRequest: true });

    expect(result).toMatchObject({ ok: true });
    expect(result.deleted).toHaveLength(2);
    expect(await mergeFiles(dir)).toEqual([]);
    expect((await readdir(dir)).sort()).toEqual([
      "fix-attempts.json",
      "ready-receipt.json",
      "seen",
    ]);
  });

  it("lists only the merge request files on a dry run, removing nothing", async () => {
    const dir = await seed();
    const result = await runClean({
      variant: "pr",
      value: "42",
      mergeRequest: true,
      dryRun: true,
    });
    expect(result.deleted).toHaveLength(2);
    expect(result.deleted.every((path) => path.includes("merge-async"))).toBe(true);
    expect(await mergeFiles(dir)).toHaveLength(2);
  });

  it("refuses while a live process holds the lock, and --force removes anyway", async () => {
    const dir = await seed();
    const held = (force: boolean) =>
      withMergeRequestLock(
        key,
        () => runClean({ variant: "pr", value: "42", mergeRequest: true, force }),
        () => {
          throw new Error("lock unexpectedly busy");
        },
      );

    const refused = await held(false);
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatch(/acme\/widgets#42/);
    expect(await mergeFiles(dir)).toHaveLength(2);

    expect(await held(true)).toMatchObject({ ok: true });
    expect(await mergeFiles(dir)).toEqual([]);
    expect(await readdir(dir)).toContain("ready-receipt.json");
  });
});
