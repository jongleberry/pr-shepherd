import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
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

/** A lock held by a dead process, kept busy by a takeover claim with the given content. */
async function seedStuckLock(claim: string | { pid: number; token: string }) {
  const stale = JSON.stringify({ pid: DEAD_PID, token: "dead" });
  await writeFile(lockFile(), stale);
  const digest = createHash("sha256").update(stale).digest("hex").slice(0, 32);
  const content = typeof claim === "string" ? claim : JSON.stringify(claim);
  const claimPath = `${lockFile()}.takeover-${digest}`;
  await writeFile(claimPath, content);
  return claimPath;
}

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
    expect(result.error).toContain("`pr-shepherd admin clean pr 42 --force`");
    expect(await pathExists(join(sd(), "acme", "widgets", "7"))).toBe(true);
    await expect(readMergeRequest(key)).resolves.toEqual(record(1));
  });

  it("refuses a lock that a crashed takeover left busy, and --force removes it", async () => {
    await claimMergeRequest(key, record(1));
    await seedStuckLock({ pid: DEAD_PID, token: "dead-claimant" });
    const refused = await runClean({ variant: "pr", value: "42" });
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("`pr-shepherd admin clean pr 42 --force`");
    await expect(readMergeRequest(key)).resolves.toEqual(record(1));

    const forced = await runClean({ variant: "pr", value: "42", force: true });
    expect(forced.ok).toBe(true);
    expect(await pathExists(prDir())).toBe(false);
  });

  it("removes a symlinked PR directory as a link without locking what it points to", async () => {
    const elsewhere = await mkdtemp(join(tmpdir(), "shepherd-clean-link-"));
    try {
      await writeFile(join(elsewhere, "keep.txt"), "kept");
      await mkdir(join(sd(), "acme", "widgets"), { recursive: true });
      await symlink(elsewhere, prDir());
      const result = await runClean({ variant: "pr", value: "42" });
      expect(result.ok).toBe(true);
      expect(await pathExists(prDir())).toBe(false);
      expect((await readdir(elsewhere)).sort()).toEqual(["keep.txt"]);
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });

  it("removes a symlinked repository directory as a link, keeping what it points to", async () => {
    const elsewhere = await mkdtemp(join(tmpdir(), "shepherd-clean-link-"));
    try {
      await writeFile(join(elsewhere, "keep.txt"), "kept");
      await mkdir(join(sd(), "acme"), { recursive: true });
      await symlink(elsewhere, join(sd(), "acme", "widgets"));
      const result = await runClean({ variant: "repo" });
      expect(result.ok).toBe(true);
      expect(await pathExists(join(sd(), "acme", "widgets"))).toBe(false);
      expect(await pathExists(join(elsewhere, "keep.txt"))).toBe(true);
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });

  it("removes PR, stack, worktree, stray and unrecognised entries, leaving no moved-aside copy", async () => {
    await claimMergeRequest(key, record(1));
    const repoDir = join(sd(), "acme", "widgets");
    await mkdir(join(repoDir, "stack-3"), { recursive: true });
    await mkdir(join(repoDir, "worktrees"), { recursive: true });
    await writeFile(join(repoDir, "stray.json"), "{}");
    await mkdir(join(sd(), "bad owner", "widgets", "5"), { recursive: true });
    const result = await runClean({ variant: "all" });
    expect(result.ok).toBe(true);
    expect(await pathExists(sd())).toBe(false);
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
