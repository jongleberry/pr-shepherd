import { describe, it, expect, vi } from "vitest";
import { join } from "node:path";
import { mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import {
  registerHooks,
  stateDir as stateDirRef,
  pathExists,
} from "../../test-helpers/commands/clean.test-support.mts";
import { caseSensitiveFs } from "../../test-helpers/state/case-sensitive-fs.mts";
import { runClean } from "./clean.mts";

registerHooks();

const sd = () => stateDirRef as unknown as string;

async function seed(owner: string, repo: string, pr: number, marker: string): Promise<void> {
  const dir = join(sd(), owner, repo, String(pr));
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "marker"), marker);
}

describe.skipIf(!caseSensitiveFs)("admin clean with state from older casings", () => {
  it("clean all removes a repository whose state is still under its old casing", async () => {
    await seed("Acme", "Widgets", 42, "old");

    const result = await runClean({ variant: "all" });

    expect(result.error).toBeUndefined();
    expect(await pathExists(sd())).toBe(false);
  });

  it("clean all removes a symlinked older casing as a link and keeps its target", async () => {
    const outside = `${sd()}-outside`;
    await mkdir(join(outside, "Widgets", "42"), { recursive: true });
    await writeFile(join(outside, "Widgets", "42", "marker"), "not state");
    await symlink(outside, join(sd(), "Acme"));
    await seed("acme", "widgets", 7, "state");

    const result = await runClean({ variant: "all" });

    expect(result.error).toBeUndefined();
    expect(await readFile(join(outside, "Widgets", "42", "marker"), "utf8")).toBe("not state");
    await rm(outside, { recursive: true, force: true });
  });

  it("clean all removes both casings of one PR", async () => {
    await seed("acme", "widgets", 42, "current");
    await seed("Acme", "Widgets", 42, "split");

    const result = await runClean({ variant: "all" });

    expect(result.error).toBeUndefined();
    expect(await pathExists(sd())).toBe(false);
  });

  it("clean pr leaves no older copy that a later run could move back", async () => {
    await seed("acme", "widgets", 42, "current");
    await seed("Acme", "Widgets", 42, "split");
    await seed("acme", "widgets", 7, "other PR");

    const result = await runClean({ variant: "pr", value: "42" });
    vi.resetModules();
    const { resolveRepoStateDir } = await import("../state/base.mts");
    const dir = resolveRepoStateDir({ owner: "Acme", repo: "Widgets" });

    expect(result.ok).toBe(true);
    expect(await pathExists(join(dir, "42"))).toBe(false);
    // Only the set-aside copy and the other PR remain.
    expect((await readdir(dir)).sort()).toEqual([
      expect.stringMatching(/^42\.superseded-[0-9a-f]{8}$/),
      "7",
    ]);
    expect(await pathExists(join(dir, "7", "marker"))).toBe(true);
  });

  it("takes one lock for two casings of one PR", async () => {
    await seed("acme", "widgets", 42, "current");
    await seed("Acme", "Widgets", 42, "split");
    vi.resetModules();
    const locks = await import("./clean-locks.mts");

    await locks.removeUnderLocks(sd(), sd());

    expect(await pathExists(sd())).toBe(false);
  });

  // Issue 979: a dry run moves nothing, and names the older casings a real run would move first.
  it("a dry run moves nothing and lists the older casing a real run moves first", async () => {
    await seed("Acme", "Widgets", 42, "old");

    const dryRun = await runClean({ variant: "pr", value: "42", dryRun: true });

    expect(dryRun).toMatchObject({ ok: true, skipped: [join(sd(), "acme", "widgets", "42")] });
    expect(dryRun.casingMoves).toEqual([join(sd(), "Acme", "Widgets")]);
    expect(await readdir(sd())).toEqual(["Acme"]);

    const real = await runClean({ variant: "pr", value: "42" });

    expect(real.deleted).toEqual([join(sd(), "acme", "widgets", "42", "marker")]);
    expect(real.casingMoves).toBeUndefined();
  });
});
