import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { directory, key, input } from "../../test-helpers/github/merge-boundary-support.mts";
import { claimMergeRequest, readMergeRequest, type MergeRequestRecord } from "./merge-request.mts";
import { claimMergeRequestLocked, updateMergeRequestStatusLocked } from "./merge-request-claim.mts";
import { clearMergeRequestIf, recordFailedResponseIf } from "./merge-request-clear.mts";
import { withMergeRequestLock } from "./merge-request-lock.mts";

vi.mock("node:fs/promises", { spy: true });
const actual = await vi.importActual<typeof fs>("node:fs/promises");
const prDirectory = () => join(directory, key.owner, key.repo, String(key.pr));
const lockFile = () => join(prDirectory(), "merge-request.lock");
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
    const [claimed, cleared, recorded] = await Promise.all([
      claimMergeRequestLocked(key, null, { ...record, startedAtUnix: 2 }, false),
      clearMergeRequestIf(key, record),
      recordFailedResponseIf(key, record, { message: "not merged" }),
      updateMergeRequestStatusLocked(key, record, (current) => ({ ...current, uncertain: true })),
    ]);
    expect(claimed).toBe(false);
    expect(cleared).toBe(false);
    expect(recorded).toBe(false);
    await expect(readMergeRequest(key)).resolves.toEqual(record);
  });
});

describe("merge-request lock takeover", () => {
  it("never lets a second takeover in while the first is paused after its re-check", async () => {
    await actual.mkdir(prDirectory(), { recursive: true });
    await actual.writeFile(lockFile(), "corrupt");
    // Pause takeover A right after it re-reads the stale lock, for as long as a takeover guard
    // could age out, while takeover B runs to completion.
    const paused = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let reads = 0;
    vi.mocked(fs.readFile).mockImplementation(async (...args: Parameters<typeof fs.readFile>) => {
      const result = await actual.readFile(...args);
      if (String(args[0]) === lockFile() && (reads += 1) === 2) {
        paused.resolve();
        await resume.promise;
      }
      return result;
    });
    let active = 0;
    let most = 0;
    const bEntered = Promise.withResolvers<void>();
    const bRelease = Promise.withResolvers<void>();
    onTestFinished(() => {
      resume.resolve();
      bRelease.resolve();
    });
    const enter = () => {
      active += 1;
      most = Math.max(most, active);
    };
    const a = withMergeRequestLock(
      key,
      async () => {
        enter();
        await Promise.resolve();
        active -= 1;
        return "a";
      },
      () => "a busy",
    );
    await paused.promise;
    for (const name of await actual.readdir(prDirectory())) {
      if (!name.includes(".guard")) continue;
      const old = new Date(Date.now() - 60_000);
      await actual.utimes(join(prDirectory(), name), old, old);
    }
    const b = withMergeRequestLock(
      key,
      async () => {
        enter();
        bEntered.resolve();
        await bRelease.promise;
        active -= 1;
        return "b";
      },
      () => "b busy",
    );
    // B either took the lock and is still inside it, or gave up.
    await Promise.race([bEntered.promise, b]);
    resume.resolve();
    const first = await a;
    bRelease.resolve();
    const second = await b;
    expect(most).toBe(1);
    expect([first, second]).toEqual(["a", "b busy"]);
  });

  it("keeps a stale lock busy while another takeover's claim exists", async () => {
    await actual.mkdir(prDirectory(), { recursive: true });
    await actual.writeFile(lockFile(), "corrupt");
    const hash = createHash("sha256").update("corrupt").digest("hex").slice(0, 32);
    await actual.writeFile(`${lockFile()}.takeover-${hash}`, "{}");
    await expect(run()).resolves.toBe("busy");
    await expect(actual.readFile(lockFile(), "utf8")).resolves.toBe("corrupt");
  });

  it("takes over a stale lock and leaves no claim behind", async () => {
    await actual.mkdir(prDirectory(), { recursive: true });
    await actual.writeFile(lockFile(), "corrupt");
    await expect(run()).resolves.toBe("ran");
    expect(await actual.readdir(prDirectory())).toEqual([]);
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

  it("surfaces a failed takeover claim", async () => {
    await actual.mkdir(prDirectory(), { recursive: true });
    await actual.writeFile(lockFile(), "corrupt");
    vi.mocked(fs.writeFile).mockImplementation(async (...args: Parameters<typeof fs.writeFile>) => {
      if (String(args[0]).includes(".takeover-"))
        throw Object.assign(new Error("no space"), { code: "ENOSPC" });
      return actual.writeFile(...args);
    });
    await expect(run()).rejects.toMatchObject({ code: "ENOSPC" });
  });
});
