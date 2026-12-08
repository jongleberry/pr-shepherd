import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, vi } from "vitest";

// `events.source` defaults to `gh`, so any poll test could reach `gh event listen`. No test may
// start the real one: this `gh` fails to start, which leaves the poll on plain intervals.
vi.mock("../src/events/gh-spawn.mts", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    spawnGh: () => {
      const child = Object.assign(new EventEmitter(), {
        stdout: null,
        stderr: null,
        kill: () => true,
      });
      queueMicrotask(() =>
        child.emit("error", Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" })),
      );
      return child;
    },
  };
});

// Every command that infers its repository from `origin` asks GitHub for the canonical name. Mocked
// GitHub sequences predate that read, so it answers with the remote's own name here; its own
// tests in canonical-repo.test.mts import the real module.
vi.mock("../src/github/canonical-repo.mts", () => ({
  canonicalRepo: async (repo: { owner: string; name: string }) => repo,
  _resetCanonicalRepos: () => {},
}));

// Each test file gets its own state directory, so derived caches one file writes (such as a
// stack-size hint) never change the reads another file's mocked GitHub sequence expects.
if (!process.env["PR_SHEPHERD_STATE_DIR"]) {
  const directory = mkdtempSync(join(tmpdir(), "shepherd-test-state-"));
  process.env["PR_SHEPHERD_STATE_DIR"] = directory;
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
}

// User-level GitHub App settings must never read the developer's real home folder.
if (!process.env["PR_SHEPHERD_HOME"]) {
  const directory = mkdtempSync(join(tmpdir(), "shepherd-test-home-"));
  process.env["PR_SHEPHERD_HOME"] = directory;
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
}
