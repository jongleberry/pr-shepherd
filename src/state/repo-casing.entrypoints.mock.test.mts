import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { caseSensitiveFs } from "../../test-helpers/state/case-sensitive-fs.mts";

// Issue 979: resolving a state path moves nothing, so each entry point runs the casing migration
// itself, before it reads state or sets up the log.
const order: string[] = [];
vi.mock("../log/setup.mts", () => ({ setupLog: vi.fn(async () => void order.push("log")) }));
vi.mock("../github/auth-target.mts", async (original) => ({
  ...(await original<typeof import("../github/auth-target.mts")>()),
  runWithAuthScope: vi.fn((work: () => unknown) => work()),
}));

/** Stop the library at its GitHub boundary, recording when it got there. */
async function stopAtGithub(): Promise<void> {
  const { runWithAuthScope } = await import("../github/auth-target.mts");
  vi.mocked(runWithAuthScope).mockImplementation(async () => {
    order.push("github");
    throw new Error("no GitHub in this test");
  });
}

let base: string;
beforeEach(async () => {
  order.length = 0;
  // Each test starts from the pass-through; `stopAtGithub` replaces it for one test only.
  const { runWithAuthScope } = await import("../github/auth-target.mts");
  vi.mocked(runWithAuthScope).mockImplementation((work: () => unknown) => work() as never);
  base = await mkdtemp(join(process.env["TMPDIR"] ?? "/tmp", "shepherd-casing-entry-"));
  process.env["PR_SHEPHERD_STATE_DIR"] = base;
  await mkdir(join(base, "Acme", "Widgets", "1"), { recursive: true });
  await writeFile(join(base, "Acme", "Widgets", "1", "marker"), "old casing");
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});
afterEach(async () => {
  delete process.env["PR_SHEPHERD_STATE_DIR"];
  process.exitCode = undefined;
  vi.restoreAllMocks();
  await rm(base, { recursive: true, force: true });
});

describe.skipIf(!caseSensitiveFs)("the casing migration at each entry point", () => {
  it("the CLI moves older casings before it sets up the log", async () => {
    const { main } = await import("../cli-parser.mts");
    vi.mocked((await import("../log/setup.mts")).setupLog).mockImplementationOnce(async () => {
      order.push(`log after ${(await readdir(base)).join(",")}`);
    });

    await main(["node", "pr-shepherd", "no-such-command"]);

    expect(order).toEqual(["log after acme"]);
  });

  it("a real `admin clean` also moves older casings before it sets up the log", async () => {
    const { main } = await import("../cli-parser.mts");
    vi.mocked((await import("../log/setup.mts")).setupLog).mockImplementationOnce(async () => {
      order.push(`log after ${(await readdir(base)).join(",")}`);
    });

    await main(["node", "pr-shepherd", "admin", "clean", "pr", "7"]);

    expect(order).toEqual(["log after acme"]);
  });

  it("an `admin clean` dry run moves nothing and sets up no log", async () => {
    const { main } = await import("../cli-parser.mts");

    await main(["node", "pr-shepherd", "admin", "clean", "all", "--dry-run"]);

    expect(await readdir(base)).toEqual(["Acme"]);
    expect(order).toEqual([]);
  });

  it("`admin log-file` moves older casings, so the path it prints holds the older log", async () => {
    const { main } = await import("../cli-parser.mts");
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    await main(["node", "pr-shepherd", "admin", "log-file"]);

    expect(await readdir(base)).toEqual(["acme"]);
  });

  it.each(["--help", "-h"])("`admin log-file %s` moves nothing", async (flag) => {
    const { main } = await import("../cli-parser.mts");
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    await main(["node", "pr-shepherd", "admin", "log-file", flag]);

    expect(await readdir(base)).toEqual(["Acme"]);
  });

  it("the library moves older casings before any GitHub or state access", async () => {
    await stopAtGithub();
    const { createPrShepherd } = await import("../api.mts");
    const client = createPrShepherd({ cwd: base, transport: "rest" });

    await expect(client.iterate({ pr: "acme/widgets#1" })).rejects.toThrow("no GitHub");

    expect(order).toEqual(["github"]);
    expect(await readdir(base)).toEqual(["acme"]);
  });

  it("the library's stateless read-only methods move nothing", async () => {
    await stopAtGithub();
    const { createPrShepherd } = await import("../api.mts");
    const client = createPrShepherd({ cwd: base, transport: "rest" });

    await expect(client.getJournal({ pr: "acme/widgets#1" })).rejects.toThrow("no GitHub");
    await expect(
      client.suggest({ pr: "acme/widgets#1", suggestions: [{ threadId: "PRRT_x", message: "m" }] }),
    ).rejects.toThrow("no GitHub");

    expect(await readdir(base)).toEqual(["Acme"]);
  });

  it("the library's read-only status moves nothing", async () => {
    await stopAtGithub();
    const { createPrShepherd } = await import("../api.mts");
    const client = createPrShepherd({ cwd: base, transport: "rest" });

    await expect(client.status({ pr: "acme/widgets#1" })).rejects.toThrow("no GitHub");

    expect(await readdir(base)).toEqual(["Acme"]);
  });
});
