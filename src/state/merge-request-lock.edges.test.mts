import * as fs from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { directory, key, input } from "../../test-helpers/github/merge-boundary-support.mts";
import { claimMergeRequest, readMergeRequest, type MergeRequestRecord } from "./merge-request.mts";
import { claimMergeRequestLocked, updateMergeRequestStatusLocked } from "./merge-request-claim.mts";
import { clearMergeRequestIf } from "./merge-request-clear.mts";
import { withMergeRequestLock } from "./merge-request-lock.mts";

vi.mock("node:fs/promises", { spy: true });
const actual = await vi.importActual<typeof fs>("node:fs/promises");
const prDirectory = () => join(directory, key.owner, key.repo, String(key.pr));
const lockFile = () => join(prDirectory(), "merge-request.lock");
const guardFile = () => `${lockFile()}.guard`;
const record: MergeRequestRecord = { version: 1, options: input, startedAtUnix: 1 };
const run = () =>
  withMergeRequestLock(
    key,
    async () => "ran",
    () => "busy",
  );

async function holdLive() {
  await actual.mkdir(prDirectory(), { recursive: true });
  await actual.writeFile(lockFile(), JSON.stringify({ pid: process.pid, token: "live" }));
}

describe("merge-request lock held by a live process", () => {
  it("makes claim, retire and status update give up without touching the record", async () => {
    await claimMergeRequest(key, record);
    await holdLive();
    const [claimed, cleared] = await Promise.all([
      claimMergeRequestLocked(key, null, { ...record, startedAtUnix: 2 }, false),
      clearMergeRequestIf(key, record),
      updateMergeRequestStatusLocked(key, record, (current) => ({ ...current, uncertain: true })),
    ]);
    expect(claimed).toBe(false);
    expect(cleared).toBe(false);
    await expect(readMergeRequest(key)).resolves.toEqual(record);
  });
});

describe("merge-request lock takeover guard", () => {
  it("removes a guard left by a crashed takeover, then takes over", async () => {
    await actual.mkdir(prDirectory(), { recursive: true });
    await actual.writeFile(lockFile(), "corrupt");
    await actual.writeFile(guardFile(), "");
    const old = new Date(Date.now() - 60_000);
    await actual.utimes(guardFile(), old, old);
    await expect(run()).resolves.toBe("ran");
    await expect(actual.access(guardFile())).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("waits while another takeover holds a fresh guard", async () => {
    await actual.mkdir(prDirectory(), { recursive: true });
    await actual.writeFile(lockFile(), "corrupt");
    await actual.writeFile(guardFile(), "");
    // A guard that vanishes before it is inspected counts as fresh.
    vi.mocked(fs.stat).mockRejectedValueOnce(Object.assign(new Error("gone"), { code: "ENOENT" }));
    await expect(run()).resolves.toBe("busy");
    await expect(actual.readFile(lockFile(), "utf8")).resolves.toBe("corrupt");
  });
});

describe("merge-request lock I/O failures", () => {
  it("surfaces an unreadable lock path", async () => {
    await actual.mkdir(lockFile(), { recursive: true });
    await expect(run()).rejects.toMatchObject({ code: "EISDIR" });
  });

  it("surfaces a failed publish", async () => {
    vi.mocked(fs.link).mockRejectedValueOnce(Object.assign(new Error("denied"), { code: "EPERM" }));
    await expect(run()).rejects.toMatchObject({ code: "EPERM" });
  });

  it("surfaces a failed guard creation", async () => {
    await actual.mkdir(prDirectory(), { recursive: true });
    await actual.writeFile(lockFile(), "corrupt");
    vi.mocked(fs.writeFile).mockImplementation(async (...args: Parameters<typeof fs.writeFile>) => {
      if (String(args[0]).endsWith(".guard"))
        throw Object.assign(new Error("no space"), { code: "ENOSPC" });
      return actual.writeFile(...args);
    });
    await expect(run()).rejects.toMatchObject({ code: "ENOSPC" });
  });
});
