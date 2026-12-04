import { describe, expect, it, vi } from "vitest";
import { repo } from "../../test-helpers/github/rest-read.test-support.mts";
import {
  apply,
  certify,
  stackedServer,
  mutations,
} from "../../test-helpers/github/rest-stack-merge-readiness.test-support.mts";
import { writeRepoMergeMethod } from "../state/merge-method-cache.mts";

// Readiness that keeps reading the PR as standalone while the membership read says stacked.
vi.mock("./rest-stack-merge-readiness.mts", () => ({
  validateRestStackMergeReadiness: vi.fn(async () => undefined),
}));
vi.mock("../github/rest-stack-read.mts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../github/rest-stack-read.mts")>();
  let reads = 0;
  return {
    ...actual,
    // Standalone for each pre-merge check, stacked after each refusal.
    readRestStackMembership: vi.fn(
      async (...args: Parameters<typeof actual.readRestStackMembership>) =>
        reads++ % 2 === 0 ? null : actual.readRestStackMembership(...args),
    ),
  };
});

describe("a cached merge refused after a late stack join", () => {
  it("starts over only once when membership reads keep disagreeing", async () => {
    const fixture = await stackedServer(true);
    await certify([101, 102]);
    await writeRepoMergeMethod(
      { owner: repo.owner, repo: repo.name },
      { method: "squash", reason: "merge-async-status-403", recordedAt: 1 },
    );
    fixture.stackChange = "join-on-sync-merge";
    await expect(apply(undefined, "default")).rejects.toMatchObject({ status: 405 });
    expect(mutations().map(({ path }) => path.split("/").at(-1))).toEqual(["merge", "merge"]);
  });
});
