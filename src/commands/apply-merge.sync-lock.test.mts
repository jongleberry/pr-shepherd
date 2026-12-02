import * as fs from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { apply, harness } from "../../test-helpers/github/merge-boundary-support.mts";

vi.mock("node:fs/promises", { spy: true });
const actual = await vi.importActual<typeof fs>("node:fs/promises");
const syncRequests = () =>
  harness.wire.requests.filter((r) => r.method === "PUT" && r.path.endsWith("/merge"));

describe("the synchronous fallback's sent marker", () => {
  it("is checked and written as one step, so two resumers cannot both send", async () => {
    await apply();
    harness.fixture.pollStatus = 403;
    harness.fixture.syncStatus = 200;
    harness.fixture.syncBody = { merged: true, sha: "d".repeat(40), message: "Merged" };
    const paused = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let fired = false;
    vi.mocked(fs.rename).mockImplementation(async (source, destination) => {
      if (!fired && String(destination).includes("merge-async-status-")) {
        // The first resumer is descheduled while it records the marker.
        fired = true;
        paused.resolve();
        await resume.promise;
      }
      return actual.rename(source, destination);
    });
    const first = apply();
    await paused.promise;
    const second = apply();
    await delay(100);
    resume.resolve();
    const results = await Promise.all([first, second]);
    expect(syncRequests()).toHaveLength(1);
    expect(results.filter((r) => r.status === "merged")).toHaveLength(1);
    expect(results.find((r) => r.status !== "merged")).toMatchObject({ uncertain: true });
  });
});
