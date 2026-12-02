import * as fs from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { directory, key, input } from "../../test-helpers/github/merge-boundary-support.mts";
import { claimMergeRequest, readMergeRequest, type MergeRequestRecord } from "./merge-request.mts";
import { clearMergeRequestIf } from "./merge-request-clear.mts";

vi.mock("node:fs/promises", { spy: true });
const actual = await vi.importActual<typeof fs>("node:fs/promises");
const record = (startedAtUnix: number): MergeRequestRecord => ({
  version: 1,
  options: input,
  startedAtUnix,
});
const mainPath = () => join(directory, key.owner, key.repo, String(key.pr), "merge-async.json");

/** Runs `race` once, right after the first read of the request, as a paused process would. */
function raceAfterFirstRead(race: () => Promise<void>) {
  let fired = false;
  vi.mocked(fs.readFile).mockImplementation(async (...args: Parameters<typeof fs.readFile>) => {
    const result = await actual.readFile(...args);
    if (!fired && String(args[0]).includes("merge-async.json")) {
      fired = true;
      await race();
    }
    return result;
  });
}

describe("clearMergeRequestIf", () => {
  it("removes the request it was given", async () => {
    const mine = record(1);
    await claimMergeRequest(key, mine);
    await expect(clearMergeRequestIf(key, mine)).resolves.toBe(true);
    await expect(readMergeRequest(key)).resolves.toBeNull();
  });

  it("leaves a request another process recorded since", async () => {
    await claimMergeRequest(key, record(2));
    await expect(clearMergeRequestIf(key, record(1))).resolves.toBe(false);
    await expect(readMergeRequest(key)).resolves.toEqual(record(2));
    expect(await fs.readdir(join(directory, key.owner, key.repo, String(key.pr)))).toEqual([
      "merge-async.json",
    ]);
  });

  it("leaves nothing to remove when the request is already gone", async () => {
    await expect(clearMergeRequestIf(key, record(1))).resolves.toBe(false);
  });

  it("restores a record it cannot read instead of destroying it", async () => {
    await fs.mkdir(join(directory, key.owner, key.repo, String(key.pr)), { recursive: true });
    await fs.writeFile(mainPath(), "corrupt");
    await expect(clearMergeRequestIf(key, record(1))).resolves.toBe(false);
    await expect(fs.readFile(mainPath(), "utf8")).resolves.toBe("corrupt");
  });

  it("never deletes a newer claim made by a process that ran while this one paused", async () => {
    const mine = record(1);
    await claimMergeRequest(key, mine);
    raceAfterFirstRead(async () => {
      await fs.rm(mainPath(), { force: true });
      await claimMergeRequest(key, record(2));
    });
    await clearMergeRequestIf(key, mine);
    await expect(readMergeRequest(key)).resolves.toEqual(record(2));
  });

  it("keeps the moved record, recoverable, when restoring it fails for another reason", async () => {
    await claimMergeRequest(key, record(2));
    vi.mocked(fs.link).mockRejectedValueOnce(
      Object.assign(new Error("no space"), { code: "ENOSPC" }),
    );
    await expect(clearMergeRequestIf(key, record(1))).rejects.toMatchObject({ code: "ENOSPC" });
    const directoryPath = join(directory, key.owner, key.repo, String(key.pr));
    const moved = (await fs.readdir(directoryPath)).filter((name) => name.includes(".supersede-"));
    expect(moved).toHaveLength(1);
    expect(JSON.parse(await fs.readFile(join(directoryPath, moved[0]!), "utf8"))).toEqual(
      record(2),
    );
  });

  it("drops a mismatched moved copy when a newer claim already holds the path", async () => {
    await claimMergeRequest(key, record(2));
    raceAfterFirstRead(async () => {
      await claimMergeRequest(key, record(3));
    });
    await expect(clearMergeRequestIf(key, record(1))).resolves.toBe(false);
    await expect(readMergeRequest(key)).resolves.toEqual(record(3));
    expect(await fs.readdir(join(directory, key.owner, key.repo, String(key.pr)))).toEqual([
      "merge-async.json",
    ]);
  });
});
