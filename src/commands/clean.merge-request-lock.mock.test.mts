import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  registerHooks,
  stateDir as stateDirRef,
  pathExists,
} from "../../test-helpers/commands/clean.test-support.mts";
import {
  claimMergeRequest,
  readMergeRequest,
  type MergeRequestRecord,
} from "../state/merge-request.mts";
import { recordFailedResponseIf } from "../state/merge-request-clear.mts";
import { withMergeRequestLock } from "../state/merge-request-lock.mts";
import { runClean } from "./clean.mts";

registerHooks();

const sd = () => stateDirRef as unknown as string;
const key = { owner: "acme", repo: "widgets", pr: 42 };
const prDir = () => join(sd(), "acme", "widgets", "42");
const lockFile = () => join(prDir(), "merge-request.lock");
const record = (startedAtUnix: number): MergeRequestRecord => ({
  version: 1,
  options: {
    requireSha: "a".repeat(40),
    mergeAction: "direct_merge",
    mergeMethod: "squash",
  },
  startedAtUnix,
});
/** A PID no process holds: above every platform's PID limit. */
const DEAD_PID = 2 ** 30;

describe("clean and the merge-request lock", () => {
  it("refuses, and removes nothing, while a live process holds a PR's lock", async () => {
    await claimMergeRequest(key, record(1));
    const result = await withMergeRequestLock(
      key,
      () => runClean({ variant: "pr", value: "42" }),
      () => {
        throw new Error("lock unexpectedly busy");
      },
    );
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/acme\/widgets#42/);
    expect(result.deleted).toEqual([]);
    await expect(readMergeRequest(key)).resolves.toEqual(record(1));
  });

  it("refuses a repo clean when any one PR's lock is held, and keeps every PR", async () => {
    await claimMergeRequest(key, record(1));
    await mkdir(join(sd(), "acme", "widgets", "7", "seen"), { recursive: true });
    const result = await withMergeRequestLock(
      key,
      () => runClean({ variant: "repo" }),
      () => {
        throw new Error("lock unexpectedly busy");
      },
    );
    expect(result.ok).toBe(false);
    expect(await pathExists(join(sd(), "acme", "widgets", "7"))).toBe(true);
    await expect(readMergeRequest(key)).resolves.toEqual(record(1));
  });

  it("still removes a PR whose dead holder left a takeover claim that keeps the lock busy", async () => {
    await claimMergeRequest(key, record(1));
    const stale = JSON.stringify({ pid: DEAD_PID, token: "dead" });
    await writeFile(lockFile(), stale);
    const digest = createHash("sha256").update(stale).digest("hex").slice(0, 32);
    await writeFile(`${lockFile()}.takeover-${digest}`, "{}");

    const result = await runClean({ variant: "pr", value: "42" });
    expect(result.ok).toBe(true);
    expect(await pathExists(prDir())).toBe(false);
  });

  it("leaves no moved-aside copy behind", async () => {
    await claimMergeRequest(key, record(1));
    const result = await runClean({ variant: "repo" });
    expect(result.ok).toBe(true);
    expect(await readdir(join(sd(), "acme"))).toEqual([]);
  });

  it("never lets a settlement write that races clean bring back the old record", async () => {
    const old = record(1);
    await claimMergeRequest(key, old);
    const [cleaned] = await Promise.all([
      runClean({ variant: "pr", value: "42" }),
      recordFailedResponseIf(key, old, { message: "failed" }),
    ]);
    expect(cleaned.ok).toBe(true);
    // Whichever ran first, the old request is gone, and a new claim is not overwritten later.
    await expect(readMergeRequest(key)).resolves.toBeNull();
    const next = record(2);
    await expect(claimMergeRequest(key, next)).resolves.toBe(true);
    await expect(recordFailedResponseIf(key, old, { message: "failed" })).resolves.toBe(false);
    await expect(readMergeRequest(key)).resolves.toEqual(next);
  });
});
