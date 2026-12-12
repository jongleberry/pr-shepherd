import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { trimLog } from "./log-retention.mts";

vi.mock("node:fs", async (original) => {
  const actual = await original<typeof import("node:fs")>();
  return { ...actual, openSync: vi.fn(actual.openSync) };
});

const TRIM_NOTE = "_Older entries were removed to keep this log under 8 MiB._\n\n";

let path: string;

beforeEach(async () => {
  const directory = `${process.env["TMPDIR"] ?? "/tmp"}/shepherd-log-trim-${randomBytes(4).toString("hex")}`;
  await mkdir(directory, { recursive: true });
  path = join(directory, "worktree.md");
});

afterEach(async () => {
  await rm(join(path, ".."), { recursive: true, force: true });
});

/** About 9 MiB of sessions, each a header and one request entry of about 64 KiB. */
function sessions(): string {
  const body = "x".repeat(64 * 1024);
  return Array.from(
    { length: 144 },
    (_, index) =>
      `## 2026-12-11T10:00:${String(index % 60).padStart(2, "0")}.000Z — pr-shepherd ${index}\n\n` +
      `### #1 GraphQL · t\n\n\`\`\`json\n${body}\n\`\`\`\n\n`,
  ).join("");
}

describe("trimLog", () => {
  it("cuts at a session header when one comes first", async () => {
    await writeFile(path, sessions());

    trimLog(path);

    const content = await readFile(path, "utf8");
    expect(content.startsWith(`${TRIM_NOTE}## 2026-12-11T10:00:`)).toBe(true);
    expect(content).toContain("— pr-shepherd 143\n");
  });

  it("keeps the log's permissions and times", async () => {
    await writeFile(path, sessions());
    await chmod(path, 0o600);
    const written = new Date("2026-11-01T00:00:00Z");
    await utimes(path, written, written);

    trimLog(path);

    const trimmed = await stat(path);
    expect(trimmed.size).toBeLessThan(5 * 1024 * 1024);
    expect(trimmed.mode & 0o777).toBe(0o600);
    expect(trimmed.mtime).toEqual(written);
  });

  it("measures and reads one file when another process trims the log first", async () => {
    const { openSync: realOpenSync } = await vi.importActual<typeof import("node:fs")>("node:fs");
    await writeFile(path, sessions());
    const replacement = `${TRIM_NOTE}### #1 GraphQL · t\n\nkept by the other trim\n`;
    vi.mocked(fs.openSync).mockImplementationOnce((...args) => {
      fs.writeFileSync(`${path}.other`, replacement);
      fs.renameSync(`${path}.other`, path);
      return realOpenSync(...args);
    });

    expect(trimLog(path)).toBe(Buffer.byteLength(replacement));
    expect(await readFile(path, "utf8")).toBe(replacement);
  });
});
