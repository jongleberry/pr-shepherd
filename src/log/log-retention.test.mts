import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  LOG_KEEP_BYTES,
  LOG_MAX_AGE_MS,
  LOG_MAX_BYTES,
  TRIM_NOTE,
  pruneStaleLogs,
  trimLog,
} from "./log-retention.mts";

vi.mock("../util/worktree.mts", () => ({
  getWorktreeKey: vi.fn().mockResolvedValue("test-worktree-abc12345"),
}));

let directory: string;

beforeEach(async () => {
  directory = `${process.env["TMPDIR"] ?? "/tmp"}/shepherd-log-retention-${randomBytes(4).toString("hex")}`;
  await mkdir(directory, { recursive: true });
});

afterEach(async () => {
  delete process.env["PR_SHEPHERD_STATE_DIR"];
  await rm(directory, { recursive: true, force: true });
});

/** A log of `count` entries, each about 64 KiB, numbered from 0. */
function entries(count: number): string {
  const filler = "x".repeat(64 * 1024);
  return Array.from({ length: count }, (_, index) => `## entry ${index}\n\n${filler}\n\n`).join("");
}

describe("trimLog", () => {
  it("keeps the newest entries, from an entry heading, under the keep size", async () => {
    const path = join(directory, "big.md");
    await writeFile(path, entries(200));

    const size = trimLog(path);

    const content = await readFile(path, "utf8");
    expect(size).toBe(Buffer.byteLength(content));
    expect(size).toBeLessThanOrEqual(LOG_KEEP_BYTES + TRIM_NOTE.length);
    expect(content.startsWith(`${TRIM_NOTE}## entry `)).toBe(true);
    expect(content).toContain("## entry 199\n");
    expect(content).not.toContain("## entry 0\n");
  });

  it("leaves a log under the cap untouched, and reports 0 for a missing log", async () => {
    const path = join(directory, "small.md");
    await writeFile(path, entries(2));

    expect(trimLog(path)).toBe((await stat(path)).size);
    expect(await readFile(path, "utf8")).toBe(entries(2));
    expect(trimLog(join(directory, "missing.md"))).toBe(0);
  });
});

describe("pruneStaleLogs", () => {
  it("removes other logs and leftover trims not written within the age limit", async () => {
    const now = Date.now();
    const old = new Date(now - LOG_MAX_AGE_MS - 60_000);
    const names = ["old.md", "recent.md", "current.md", "old.md.123.trim", "notes.txt"];
    for (const name of names) await writeFile(join(directory, name), "x");
    for (const name of ["old.md", "current.md", "old.md.123.trim", "notes.txt"])
      await utimes(join(directory, name), old, old);

    pruneStaleLogs(directory, join(directory, "current.md"), now);

    const left = await Promise.all(
      names.map((name) =>
        stat(join(directory, name)).then(
          () => name,
          () => undefined,
        ),
      ),
    );
    expect(left.filter(Boolean)).toEqual(["recent.md", "current.md", "notes.txt"]);
  });
});

describe("the debug log stays bounded", () => {
  it("trims the log once appends pass the cap", async () => {
    process.env["PR_SHEPHERD_STATE_DIR"] = directory;
    vi.resetModules();
    const { initLog, appendEntry } = await import("./log-file.mts");
    const path = await initLog({ owner: "acme", repo: "widgets" });

    const chunk = entries(16);
    appendEntry(chunk);
    while ((await stat(path!)).size <= LOG_MAX_BYTES - chunk.length) appendEntry(chunk);
    appendEntry(chunk);
    appendEntry(chunk);

    expect((await stat(path!)).size).toBeLessThanOrEqual(LOG_MAX_BYTES);
    expect(await readFile(path!, "utf8")).toMatch(/^_Older entries were removed/);
  });
});

describe("a failed trim", () => {
  afterEach(() => {
    vi.doUnmock("./log-retention.mts");
  });

  it("keeps logging, and does not retry the trim on every append", async () => {
    process.env["PR_SHEPHERD_STATE_DIR"] = directory;
    vi.resetModules();
    const trim = vi.fn(() => {
      throw new Error("disk full");
    });
    vi.doMock("./log-retention.mts", async (original) => ({
      ...(await original<typeof import("./log-retention.mts")>()),
      trimLog: trim,
    }));
    const { initLog, appendEntry } = await import("./log-file.mts");
    const path = await initLog({ owner: "acme", repo: "widgets" });

    appendEntry("x".repeat(LOG_MAX_BYTES + 1));
    appendEntry("## after\n");

    expect(trim).toHaveBeenCalledTimes(2);
    expect(await readFile(path!, "utf8")).toContain("## after\n");
  });
});
