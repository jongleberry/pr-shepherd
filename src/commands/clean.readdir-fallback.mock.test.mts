import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";

const { mockStat, mockReaddir, mockRealpath } = vi.hoisted(() => ({
  mockStat: vi.fn(),
  mockReaddir: vi.fn(),
  mockRealpath: vi.fn(),
}));

const { mockRm, mockRename } = vi.hoisted(() => ({ mockRm: vi.fn(), mockRename: vi.fn() }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    realpath: mockRealpath,
    stat: mockStat,
    readdir: mockReaddir,
    rm: mockRm,
    rename: mockRename,
  };
});

vi.mock("../github/client.mts", () => ({
  getRepoInfo: vi.fn().mockResolvedValue({ owner: "acme", name: "widgets" }),
  getCurrentBranch: vi.fn().mockResolvedValue("feature/test"),
  getCurrentPrNumber: vi.fn().mockResolvedValue(42),
  getPrNumberForBranch: vi.fn().mockResolvedValue(42),
}));

import { runClean } from "./clean.mts";

const BASE = join(tmpdir(), "clean-fs-mock-test");
const actualFs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");

beforeEach(() => {
  process.env["PR_SHEPHERD_STATE_DIR"] = BASE;
  mockRealpath.mockImplementation((p: string) => Promise.resolve(p));
  mockStat.mockResolvedValue({});
  mockReaddir.mockResolvedValue([]);
  mockRm.mockResolvedValue(undefined);
  mockRename.mockImplementation(actualFs.rename);
});

afterEach(async () => {
  delete process.env["PR_SHEPHERD_STATE_DIR"];
  await actualFs.rm(BASE, { recursive: true, force: true });
});

describe("clean — readdir fallback", () => {
  it("uses target path as single deleted entry when readdir throws", async () => {
    mockReaddir.mockRejectedValue(new Error("EACCES: permission denied"));
    const result = await runClean({ variant: "all", dryRun: true });
    expect(result.ok).toBe(true);
    expect(result.deleted).toHaveLength(1);
    expect(result.deleted[0]).toBe(result.target);
  });
});

describe("clean — stat non-ENOENT error", () => {
  it("returns ok=false when stat throws a non-ENOENT error", async () => {
    const err = Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    mockStat.mockRejectedValue(err);
    const result = await runClean({ variant: "all" });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Failed to stat target/);
  });
});

describe("clean — rm failure", () => {
  it("returns ok=false when rm throws", async () => {
    mockReaddir.mockImplementation((_dir: string, opts?: { withFileTypes?: boolean }) =>
      Promise.resolve(
        opts?.withFileTypes ? [{ name: "stray.log", isDirectory: () => false }] : ["stray.log"],
      ),
    );
    mockRm.mockRejectedValue(new Error("EACCES: permission denied"));
    const result = await runClean({ variant: "all" });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Failed to remove target/);
  });
});

describe("clean — parents and refused renames", () => {
  it("leaves a parent it cannot remove in place", async () => {
    // The listing (mocked empty) misses this file, so the base is not empty when it is removed.
    await actualFs.mkdir(BASE, { recursive: true });
    await actualFs.writeFile(join(BASE, "arrived-meanwhile.json"), "{}");
    const result = await runClean({ variant: "all" });
    expect(result.ok).toBe(true);
    await expect(actualFs.readdir(BASE)).resolves.toEqual(["arrived-meanwhile.json"]);
  });

  it("empties a PR directory in place, keeping its lock file, when the rename is refused", async () => {
    const prDir = join(BASE, "acme", "widgets", "42");
    await actualFs.mkdir(prDir, { recursive: true });
    mockRename.mockRejectedValue(Object.assign(new Error("EXDEV"), { code: "EXDEV" }));
    mockReaddir.mockResolvedValue(["merge-async.json", "merge-request.lock"]);
    const result = await runClean({ variant: "pr", value: "42" });
    expect(result.ok).toBe(true);
    expect(mockRm.mock.calls.map(([path]) => path)).toEqual([join(prDir, "merge-async.json")]);
  });
});
