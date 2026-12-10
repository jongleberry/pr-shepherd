import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const { mockLink } = vi.hoisted(() => ({ mockLink: vi.fn() }));

vi.mock("./guarded-fs.mts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./guarded-fs.mts")>()),
  link: mockLink,
}));

import { withMergeRequestLock } from "./merge-request-lock.mts";

const actualFs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
const key = { owner: "acme", repo: "widgets", pr: 42 };
const failure = (code: string) => Object.assign(new Error(code), { code });
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "pr-shepherd-lock-retry-"));
  process.env["PR_SHEPHERD_STATE_DIR"] = directory;
  mockLink.mockReset();
  mockLink.mockImplementation(actualFs.link);
});

afterEach(async () => {
  delete process.env["PR_SHEPHERD_STATE_DIR"];
  await rm(directory, { recursive: true, force: true });
});

describe("withMergeRequestLock when clean moves the PR directory away", () => {
  it("retries an attempt whose directory vanished, and then holds the lock", async () => {
    mockLink.mockRejectedValueOnce(failure("ENOENT"));
    await expect(
      withMergeRequestLock(
        key,
        async () => "held",
        () => "busy",
      ),
    ).resolves.toBe("held");
    expect(mockLink).toHaveBeenCalledTimes(2);
  });

  it("still fails on any other filesystem error", async () => {
    mockLink.mockRejectedValueOnce(failure("EACCES"));
    await expect(
      withMergeRequestLock(
        key,
        async () => "held",
        () => "busy",
      ),
    ).rejects.toThrow("EACCES");
  });
});
