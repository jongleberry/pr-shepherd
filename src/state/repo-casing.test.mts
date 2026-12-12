import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolvePrStatePath, resolveRepoStateDir } from "./base.mts";
import { runReadOnly } from "../execution-context.mts";

/** A case-insensitive filesystem (the macOS default) cannot hold two casings of one folder. */
const caseSensitive = (() => {
  const probe = mkdtempSync(join(tmpdir(), "shepherd-case-probe-"));
  writeFileSync(join(probe, "Probe"), "");
  const sensitive = !existsSync(join(probe, "probe"));
  rmSync(probe, { recursive: true, force: true });
  return sensitive;
})();

let base: string;

beforeEach(async () => {
  base = `${process.env["TMPDIR"] ?? "/tmp"}/shepherd-repo-casing-${randomBytes(4).toString("hex")}`;
  await mkdir(base, { recursive: true });
  process.env["PR_SHEPHERD_STATE_DIR"] = base;
});

afterEach(async () => {
  delete process.env["PR_SHEPHERD_STATE_DIR"];
  await rm(base, { recursive: true, force: true });
});

async function seed(owner: string, repo: string, marker: string, modified?: Date): Promise<void> {
  const dir = join(base, owner, repo, "42");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "marker"), marker);
  if (modified) await utimes(join(base, owner, repo), modified, modified);
}

describe("state paths ignore the PR reference's casing", () => {
  it("gives every casing of one repository the same lowercase directory", () => {
    expect(resolvePrStatePath({ owner: "Acme", repo: "Widgets", pr: 42 }, "seen")).toBe(
      join(base, "acme", "widgets", "42", "seen"),
    );
    expect(resolveRepoStateDir({ owner: "ACME", repo: "widgets" })).toBe(
      join(base, "acme", "widgets"),
    );
  });
});

describe.skipIf(!caseSensitive)("moving mixed-case state on a case-sensitive filesystem", () => {
  it("moves a mixed-case directory to the lowercase path and removes its empty owner", async () => {
    await seed("Acme", "Widgets", "kept");

    const dir = resolveRepoStateDir({ owner: "acme", repo: "widgets" });

    expect(await readFile(join(dir, "42", "marker"), "utf8")).toBe("kept");
    expect(await readdir(base)).toEqual(["acme"]);
  });

  it("moves the newest of several casings and leaves the others", async () => {
    await seed("Acme", "Widgets", "older", new Date(Date.now() - 60_000));
    await seed("ACME", "widgets", "newer");
    await seed("Acme", "Gadgets", "other repository");

    const dir = resolveRepoStateDir({ owner: "Acme", repo: "WIDGETS" });

    expect(await readFile(join(dir, "42", "marker"), "utf8")).toBe("newer");
    expect(await readFile(join(base, "Acme", "Widgets", "42", "marker"), "utf8")).toBe("older");
    expect(await readdir(join(base, "Acme"))).toEqual(["Gadgets", "Widgets"]);
  });

  it("keeps the lowercase directory's own state over another casing's", async () => {
    await seed("acme", "widgets", "current");
    await seed("Acme", "Widgets", "split");

    const dir = resolveRepoStateDir({ owner: "Acme", repo: "Widgets" });

    expect(await readFile(join(dir, "42", "marker"), "utf8")).toBe("current");
    expect(await readFile(join(base, "Acme", "Widgets", "42", "marker"), "utf8")).toBe("split");
  });

  it("moves the state of a split repository that the lowercase directory lacks", async () => {
    await seed("acme", "widgets", "current");
    await mkdir(join(base, "Acme", "Widgets", "7"), { recursive: true });
    await writeFile(join(base, "Acme", "Widgets", "7", "marker"), "only under the other casing");

    const dir = resolveRepoStateDir({ owner: "acme", repo: "widgets" });

    expect(await readFile(join(dir, "7", "marker"), "utf8")).toBe("only under the other casing");
    expect(await readdir(base)).toEqual(["acme"]);
  });

  it("leaves the mixed-case directory in place when the move fails", async () => {
    await seed("Acme", "Widgets", "kept");
    await writeFile(join(base, "acme"), "a file where the owner directory would go");

    resolveRepoStateDir({ owner: "acme", repo: "widgets" });

    expect(await readFile(join(base, "Acme", "Widgets", "42", "marker"), "utf8")).toBe("kept");
  });
});

describe("state paths without a move", () => {
  it("names the path when the state base does not exist yet", () => {
    process.env["PR_SHEPHERD_STATE_DIR"] = join(base, "missing");

    expect(resolveRepoStateDir({ owner: "Acme", repo: "Widgets" })).toBe(
      join(base, "missing", "acme", "widgets"),
    );
  });

  it("moves nothing inside a read-only scope", async () => {
    await seed("Acme", "Widgets", "kept");

    runReadOnly(() => resolveRepoStateDir({ owner: "acme", repo: "widgets" }));

    expect(await readdir(base)).toEqual(["Acme"]);
  });
});
