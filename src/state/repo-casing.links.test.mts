import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveRepoStateDir } from "./base.mts";

vi.mock("node:fs", async (original) => {
  const actual = await original<typeof import("node:fs")>();
  return { ...actual, lstatSync: vi.fn(actual.lstatSync) };
});

let root: string;
let base: string;

beforeEach(async () => {
  root = `${process.env["TMPDIR"] ?? "/tmp"}/shepherd-repo-links-${randomBytes(4).toString("hex")}`;
  base = join(root, "state");
  await mkdir(join(base, "acme", "widgets", "42"), { recursive: true });
  await writeFile(join(base, "acme", "widgets", "42", "marker"), "kept");
  process.env["PR_SHEPHERD_STATE_DIR"] = base;
});

afterEach(async () => {
  vi.mocked(fs.lstatSync).mockReset();
  delete process.env["PR_SHEPHERD_STATE_DIR"];
  await rm(root, { recursive: true, force: true });
});

describe("older casings that are links", () => {
  it("moves nothing out of a symlinked owner folder", async () => {
    await mkdir(join(root, "elsewhere", "Widgets", "7"), { recursive: true });
    await writeFile(join(root, "elsewhere", "Widgets", "7", "marker"), "not state");
    await symlink(join(root, "elsewhere"), join(base, "Acme"));

    const dir = resolveRepoStateDir({ owner: "acme", repo: "widgets" });

    expect(await readdir(dir)).toEqual(["42"]);
    expect(await readFile(join(root, "elsewhere", "Widgets", "7", "marker"), "utf8")).toBe(
      "not state",
    );
  });

  it("moves nothing when another casing is the lowercase folder itself", async () => {
    // A case-insensitive filesystem: `Acme` is the same real directory as `acme`.
    await symlink(join(base, "acme"), join(base, "Acme"));
    const { lstatSync: realLstat, statSync } =
      await vi.importActual<typeof import("node:fs")>("node:fs");
    vi.mocked(fs.lstatSync).mockImplementation(((path: string, options?: object) =>
      String(path).includes(`${base}/Acme`)
        ? statSync(path, options)
        : realLstat(path, options)) as typeof fs.lstatSync);

    const dir = resolveRepoStateDir({ owner: "acme", repo: "widgets" });

    expect(await readdir(dir)).toEqual(["42"]);
    expect(await readFile(join(dir, "42", "marker"), "utf8")).toBe("kept");
  });
});
