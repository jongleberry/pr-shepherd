import * as fs from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { directory, key } from "../../test-helpers/github/merge-boundary-support.mts";
import { mergeHead, mergeUuid } from "../../test-helpers/github/merge-wire.mts";
import {
  claimMergeRequest,
  readMergeRequest,
  writeMergeRequestStatus,
  type MergeRequestRecord,
} from "./merge-request.mts";
import { claimMergeRequestLocked } from "./merge-request-claim.mts";
import { withMergeRequestLock } from "./merge-request-lock.mts";

vi.mock("node:fs/promises", { spy: true });
const actual = await vi.importActual<typeof fs>("node:fs/promises");
const prDirectory = () => join(directory, key.owner, key.repo, String(key.pr));
const lockFile = () => join(prDirectory(), "merge-request.lock");

const unreadableDefault: MergeRequestRecord = {
  version: 1,
  options: { requireSha: mergeHead, mergeAction: "default" },
  startedAtUnix: 1,
  uuid: mergeUuid,
  statusUnreadable: true,
};
const retry = (startedAtUnix: number): MergeRequestRecord => ({
  version: 1,
  options: { requireSha: mergeHead, mergeAction: "direct_merge", mergeMethod: "squash" },
  startedAtUnix,
});

/** Pauses the first read of the request after `arm()`, as a descheduled process would. */
function pauseNextRequestRead() {
  const paused = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  let fired = false;
  vi.mocked(fs.readFile).mockImplementation(async (...args: Parameters<typeof fs.readFile>) => {
    const result = await actual.readFile(...args);
    if (!fired && String(args[0]).endsWith("merge-async.json")) {
      fired = true;
      paused.resolve();
      await resume.promise;
    }
    return result;
  });
  return { paused: paused.promise, resume: resume.resolve };
}

/** Resolves once `count` distinct lock attempts have found the lock held (EEXIST on its link). */
function lockContenders(count: number) {
  const contended = Promise.withResolvers<void>();
  const holders = new Set<string>();
  vi.mocked(fs.link).mockImplementation(async (...args: Parameters<typeof fs.link>) => {
    try {
      await actual.link(...args);
    } catch (error) {
      if (String(args[1]) === lockFile() && (error as NodeJS.ErrnoException).code === "EEXIST") {
        holders.add(String(args[0]));
        if (holders.size >= count) contended.resolve();
      }
      throw error;
    }
  });
  const deadline = setTimeout(
    () => contended.reject(new Error(`fewer than ${count} lock contenders within 2s`)),
    2000,
  );
  return contended.promise.finally(() => clearTimeout(deadline));
}

describe("exclusive ownership across claim and supersede", () => {
  it("keeps A's claim when B superseded the same record and C claimed an empty path meanwhile", async () => {
    // A and B both read the same unreadable default record; C read an empty path.
    await claimMergeRequest(key, unreadableDefault);
    await writeMergeRequestStatus(key, unreadableDefault);
    const read = (await readMergeRequest(key))!;
    const gate = pauseNextRequestRead();
    const a = claimMergeRequestLocked(key, read, retry(10), true);
    await gate.paused;
    const contending = lockContenders(2);
    const b = claimMergeRequestLocked(key, read, retry(20), true);
    const c = claimMergeRequestLocked(key, null, retry(30), false);
    // B and C have each found A's lock held before A resumes.
    await contending;
    gate.resume();
    await expect(Promise.all([a, b, c])).resolves.toEqual([true, false, false]);
    await expect(readMergeRequest(key)).resolves.toEqual({
      ...retry(10),
      supersededUuid: mergeUuid,
    });
    // No vacant window, no `.supersede-*` remnant, and the old status file is retired.
    expect(await actual.readdir(prDirectory())).toEqual(["merge-async.json"]);
  });
});

describe("withMergeRequestLock", () => {
  it("answers busy while a live holder keeps the lock", async () => {
    const inner = await withMergeRequestLock(
      key,
      () =>
        withMergeRequestLock(
          key,
          async () => "ran",
          () => "busy",
        ),
      () => "outer busy",
    );
    expect(inner).toBe("busy");
    await expect(actual.access(lockFile())).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("takes over a lock whose holder is gone", async () => {
    await actual.mkdir(prDirectory(), { recursive: true });
    await actual.writeFile(lockFile(), JSON.stringify({ pid: 2 ** 22 + 1, token: "dead" }));
    await expect(
      withMergeRequestLock(
        key,
        async () => "ran",
        () => "busy",
      ),
    ).resolves.toBe("ran");
    await expect(actual.access(lockFile())).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps a live lock linked while it was judging an unreadable one", async () => {
    await actual.mkdir(prDirectory(), { recursive: true });
    await actual.writeFile(lockFile(), "corrupt");
    const live = JSON.stringify({ pid: process.pid, token: "live" });
    let swapped = false;
    vi.mocked(fs.readFile).mockImplementation(async (...args: Parameters<typeof fs.readFile>) => {
      const result = await actual.readFile(...args);
      if (!swapped && String(args[0]) === lockFile()) {
        // Another process replaces the corrupt lock with its own before the guarded re-read.
        swapped = true;
        await actual.unlink(lockFile());
        await actual.writeFile(lockFile(), live);
      }
      return result;
    });
    await expect(
      withMergeRequestLock(
        key,
        async () => "ran",
        () => "busy",
      ),
    ).resolves.toBe("busy");
    await expect(actual.readFile(lockFile(), "utf8")).resolves.toBe(live);
  });

  it("never removes a lock another holder took over", async () => {
    const other = JSON.stringify({ pid: process.pid, token: "other" });
    await withMergeRequestLock(
      key,
      () => actual.writeFile(lockFile(), other),
      () => undefined,
    );
    await expect(actual.readFile(lockFile(), "utf8")).resolves.toBe(other);
  });
});
