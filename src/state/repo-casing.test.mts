import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resolvePrStatePath, resolveRepoStateDir } from "./base.mts";
import { runReadOnly } from "../execution-context.mts";
import { listMixedCaseRepoDirs, migrateStateCasing } from "./repo-casing.mts";
import { caseSensitiveFs } from "../../test-helpers/state/case-sensitive-fs.mts";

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

/** The one `42.superseded-<id>` entry in `dir`. */
async function superseded(dir: string): Promise<string> {
  const names = (await readdir(dir)).filter((name) => name.startsWith("42.superseded-"));
  expect(names).toHaveLength(1);
  return names[0]!;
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

/** The explicit migration, then the lowercase path it moved state into. */
function migrate(key: { owner: string; repo: string }): string {
  migrateStateCasing();
  return resolveRepoStateDir(key);
}

describe.skipIf(!caseSensitiveFs)("moving mixed-case state on a case-sensitive filesystem", () => {
  it("moves a mixed-case directory to the lowercase path and removes its empty owner", async () => {
    await seed("Acme", "Widgets", "kept");

    const dir = migrate({ owner: "acme", repo: "widgets" });

    expect(await readFile(join(dir, "42", "marker"), "utf8")).toBe("kept");
    expect(await readdir(base)).toEqual(["acme"]);
  });

  it("moves the newest casing's state in, sets older copies aside, and moves every repository", async () => {
    await seed("Acme", "Widgets", "older", new Date(Date.now() - 60_000));
    await seed("ACME", "widgets", "newer");
    await seed("Acme", "Gadgets", "other repository");

    const dir = migrate({ owner: "Acme", repo: "WIDGETS" });

    expect(await readFile(join(dir, "42", "marker"), "utf8")).toBe("newer");
    expect(await readFile(join(dir, await superseded(dir), "marker"), "utf8")).toBe("older");
    expect(await readFile(join(base, "acme", "gadgets", "42", "marker"), "utf8")).toBe(
      "other repository",
    );
    expect(await readdir(base)).toEqual(["acme"]);
  });

  it("keeps the lowercase directory's own state and sets another casing's copy aside", async () => {
    await seed("acme", "widgets", "current");
    await seed("Acme", "Widgets", "split");

    const dir = migrate({ owner: "Acme", repo: "Widgets" });

    expect(await readFile(join(dir, "42", "marker"), "utf8")).toBe("current");
    expect(await readFile(join(dir, await superseded(dir), "marker"), "utf8")).toBe("split");
    expect(await readdir(base)).toEqual(["acme"]);
  });

  it("moves the state of a split repository that the lowercase directory lacks", async () => {
    await seed("acme", "widgets", "current");
    await mkdir(join(base, "Acme", "Widgets", "7"), { recursive: true });
    await writeFile(join(base, "Acme", "Widgets", "7", "marker"), "only under the other casing");

    const dir = migrate({ owner: "acme", repo: "widgets" });

    expect(await readFile(join(dir, "7", "marker"), "utf8")).toBe("only under the other casing");
    expect(await readdir(base)).toEqual(["acme"]);
  });

  it("leaves the mixed-case directory in place when the move fails", async () => {
    await seed("Acme", "Widgets", "kept");
    await writeFile(join(base, "acme"), "a file where the owner directory would go");

    migrateStateCasing();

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

    runReadOnly(() => migrateStateCasing());

    expect(await readdir(base)).toEqual(["Acme"]);
  });

  // Issue 979: resolving a path only computes it; the migration is a separate, explicit step.
  it("moves nothing when a path is resolved", async () => {
    await seed("Acme", "Widgets", "kept");

    expect(resolveRepoStateDir({ owner: "Acme", repo: "Widgets" })).toBe(
      join(base, "acme", "widgets"),
    );

    expect(await readdir(base)).toEqual(["Acme"]);
  });

  it("migrates a state base once per process", async () => {
    migrateStateCasing();
    await seed("Acme", "Widgets", "written after the migration ran");

    migrateStateCasing();

    expect(await readdir(base)).toEqual(["Acme"]);
  });
});

describe.skipIf(!caseSensitiveFs)("listing mixed-case state for a dry run", () => {
  it("lists each older casing the migration would move, and moves nothing", async () => {
    await seed("acme", "widgets", "current");
    await seed("Acme", "Widgets", "split");
    await seed("ACME", "Gadgets", "other repository");

    expect(listMixedCaseRepoDirs(base).sort()).toEqual([
      join(base, "ACME", "Gadgets"),
      join(base, "Acme", "Widgets"),
    ]);
    expect((await readdir(base)).sort()).toEqual(["ACME", "Acme", "acme"]);
  });
});
