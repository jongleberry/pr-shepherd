import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../github/client.mts", () => ({ getRepoInfo: vi.fn() }));

import { EXIT } from "../exit-codes.mts";
import { getRepoInfo } from "../github/client.mts";
import { resolvePrStatePath } from "../state/base.mts";
import { handleWatchStatus } from "./watch-status-handler.mts";

let seq = 0;
let repo: { owner: string; name: string };
let out: string[];
let err: string[];

const lockPath = (pr: number): string =>
  resolvePrStatePath({ owner: repo.owner, repo: repo.name, pr }, "watch.lock.json");

function writeLock(pr: number, holder: object): void {
  mkdirSync(dirname(lockPath(pr)), { recursive: true });
  writeFileSync(lockPath(pr), JSON.stringify(holder));
}

beforeEach(() => {
  seq += 1;
  repo = { owner: "acme", name: `status-${seq}` };
  vi.mocked(getRepoInfo).mockReset().mockResolvedValue(repo);
  out = [];
  err = [];
  process.exitCode = undefined;
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => out.push(String(chunk)) > 0);
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => err.push(String(chunk)) > 0);
});
afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

describe("handleWatchStatus", () => {
  it("prints help before rejecting flags or reading state", async () => {
    await handleWatchStatus(["--help", "--bogus"]);
    expect(out.join("")).toContain("pr-shepherd admin watch-status");
    expect(err).toEqual([]);
    expect(process.exitCode).toBeUndefined();
    expect(getRepoInfo).not.toHaveBeenCalled();
  });

  it("exits 0 and says not watched when no lock exists, without creating state", async () => {
    await handleWatchStatus(["7"]);
    expect(out.join("")).toBe(`${repo.owner}/${repo.name}#7 is not watched.\n`);
    expect(process.exitCode).toBeUndefined();
    expect(() => readdirSync(dirname(lockPath(7)))).toThrow();
  });

  it("exits 17 and names the holder when a live process holds the lock", async () => {
    writeLock(7, { pr: 7, pid: process.pid, flags: ["--merge"] });
    await handleWatchStatus(["7"]);
    expect(out.join("")).toBe(
      `${repo.owner}/${repo.name}#7 is watched by PID ${process.pid} (flags: --merge).\n`,
    );
    expect(process.exitCode).toBe(EXIT.WATCHED);
  });

  it("shows flags as none when the holder has none", async () => {
    writeLock(7, { pr: 7, pid: process.pid, flags: [] });
    await handleWatchStatus(["7"]);
    expect(out.join("")).toContain("(flags: none)");
  });

  it("treats a lock whose process is gone as not watched and leaves the file", async () => {
    const kill = vi.spyOn(process, "kill").mockImplementation(() => {
      throw Object.assign(new Error("gone"), { code: "ESRCH" });
    });
    writeLock(7, { pr: 7, pid: 2_000_000, flags: [] });
    await handleWatchStatus(["7"]);
    expect(kill).toHaveBeenCalledWith(2_000_000, 0);
    expect(out.join("")).toContain("is not watched");
    expect(process.exitCode).toBeUndefined();
    expect(readdirSync(dirname(lockPath(7)))).toEqual(["watch.lock.json"]);
  });

  it("exits 65 and says unknown for an unparseable lock, in text and JSON", async () => {
    mkdirSync(dirname(lockPath(7)), { recursive: true });
    writeFileSync(lockPath(7), "not json");
    await handleWatchStatus(["7"]);
    expect(out.join("")).toContain("unreadable or not valid");
    expect(out.join("")).not.toContain("is not watched");
    expect(process.exitCode).toBe(EXIT.DATAERR);
    out.length = 0;
    await handleWatchStatus(["7", "--format", "json"]);
    expect(JSON.parse(out.join(""))).toEqual({
      repo: `${repo.owner}/${repo.name}`,
      pr: 7,
      unreadable: true,
    });
    expect(readdirSync(dirname(lockPath(7)))).toEqual(["watch.lock.json"]);
  });

  it("prints JSON for a watched and an unwatched PR", async () => {
    writeLock(7, { pr: 7, pid: process.pid, flags: ["--until-terminal"] });
    await handleWatchStatus(["7", "--format", "json"]);
    expect(JSON.parse(out.join(""))).toEqual({
      repo: `${repo.owner}/${repo.name}`,
      pr: 7,
      watched: true,
      pid: process.pid,
      flags: ["--until-terminal"],
    });
    out.length = 0;
    process.exitCode = undefined;
    await handleWatchStatus(["8", "--format=json"]);
    expect(JSON.parse(out.join(""))).toEqual({
      repo: `${repo.owner}/${repo.name}`,
      pr: 8,
      watched: false,
    });
    expect(process.exitCode).toBeUndefined();
  });

  it("uses the repository named by a qualified PR instead of origin", async () => {
    await handleWatchStatus(["other/thing#9"]);
    expect(out.join("")).toBe("other/thing#9 is not watched.\n");
    expect(getRepoInfo).not.toHaveBeenCalled();
  });

  it("exits 64 without a PR, with extra arguments, an unknown flag, or a bad format", async () => {
    for (const args of [[], ["7", "8"], ["7", "--bogus"], ["7", "--format", "xml"]]) {
      process.exitCode = undefined;
      await handleWatchStatus(args);
      expect(process.exitCode).toBe(EXIT.USAGE);
    }
    expect(err.join("")).toContain("exactly one PR is required");
    expect(err.join("")).toContain('unknown flag "--bogus"');
    expect(err.join("")).toContain('--format must be "text" or "json"');
    expect(out.join("")).toBe("");
  });
});
