import { describe, expect, it, vi } from "vitest";

vi.mock("node:child_process", () => ({ spawn: vi.fn(() => ({})) }));

import { spawn } from "node:child_process";

// The test setup replaces `gh-spawn.mts` everywhere; this file checks the real one.
const { spawnGh } = await vi.importActual<typeof import("./gh-spawn.mts")>("./gh-spawn.mts");

describe("spawnGh", () => {
  it("pins GH_HOST to github.com and pipes output", () => {
    spawnGh(["event", "subscription", "list"]);
    expect(spawn).toHaveBeenCalledWith("gh", ["event", "subscription", "list"], {
      env: expect.objectContaining({ GH_HOST: "github.com" }),
      stdio: ["ignore", "pipe", "pipe"],
    });
  });

  it("starts a detached child with no pipes, so a cleanup outlives the process", () => {
    spawnGh(["event", "subscription", "delete", "sub_1"], { detached: true });
    expect(spawn).toHaveBeenLastCalledWith("gh", ["event", "subscription", "delete", "sub_1"], {
      env: expect.objectContaining({ GH_HOST: "github.com" }),
      stdio: "ignore",
      detached: true,
    });
  });
});
