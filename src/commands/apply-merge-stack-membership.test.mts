import { beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubRequestError } from "../github/errors.mts";
import { readRestStackMembership } from "../github/rest-stack-read.mts";
import type { RestMergeOptions } from "../github/rest-merge.mts";
import { mergeResultFactory } from "./apply-merge-output.mts";
import {
  keepRefusedFallback,
  stackedFailure,
  supersedeRefusal,
} from "./apply-merge-stack-membership.mts";
import type { ResumeContext } from "./apply-merge-resume.mts";

vi.mock("../github/rest-stack-read.mts", () => ({ readRestStackMembership: vi.fn() }));

const repo = { owner: "octocat", name: "hello-world" };
const options: RestMergeOptions = { requireSha: "c".repeat(40), mergeAction: "default" };
const ctx: ResumeContext = {
  repo,
  pr: 102,
  key: { owner: repo.owner, repo: repo.name, pr: 102 },
  existing: { version: 1, options, startedAtUnix: 1, claimId: "claim", uuid: "uuid" },
  options,
  factory: mergeResultFactory(102, repo, options),
};
const stack = { number: 42, node_id: "STACK_42", base: { ref: "main" }, pull_requests: [] };

beforeEach(() => {
  vi.mocked(readRestStackMembership).mockReset();
});

describe("stackedFailure", () => {
  it("allows the fallback only for a confirmed standalone PR", async () => {
    vi.mocked(readRestStackMembership).mockResolvedValue(null);
    await expect(stackedFailure(ctx, 403)).resolves.toBeNull();
    vi.mocked(readRestStackMembership).mockResolvedValue(stack);
    await expect(stackedFailure(ctx, 403)).resolves.toMatchObject({ uncertain: true });
  });

  it.each([
    [new GitHubRequestError("Malformed stack", { status: 200 }), "Malformed stack. Retry"],
    [new TypeError("fetch failed"), "the stack lookup failed (fetch failed). Retry"],
    [
      new GitHubRequestError("throttled", { status: 403, retryAfterSeconds: 60 }),
      "the stack lookup was rate limited (HTTP 403, secondary limit). Retry the same command after 60s.",
    ],
    [
      new GitHubRequestError("throttled", {
        status: 403,
        rateLimit: { remaining: 0, limit: 5000, resetAt: 1_800_000_000 },
      }),
      "the stack lookup was rate limited (HTTP 403, primary limit). Retry the same command after 2027-01-15T08:00:00.000Z.",
    ],
    [
      new GitHubRequestError("throttled", { status: 403, responseMessage: "secondary rate limit" }),
      "the stack lookup was rate limited (HTTP 403, secondary limit). Retry the same command after backing off for at least a minute.",
    ],
    [
      new GitHubRequestError("throttled", {
        status: 403,
        responseMessage: "secondary rate limit",
        rateLimit: { remaining: 4000, limit: 5000, resetAt: 1_800_000_000 },
      }),
      "the stack lookup was rate limited (HTTP 403, secondary limit). Retry the same command after backing off for at least a minute.",
    ],
    [
      new GitHubRequestError("Repository not enabled for this session", {
        status: 403,
        responseMessage: "Repository not enabled for this session",
      }),
      "the session proxy refused the stack lookup (Repository not enabled for this session). Enable repository access",
    ],
    ["socket closed", "the stack lookup failed (socket closed). Retry"],
  ])("names a lookup failure that is not an access problem: %s", async (error, expected) => {
    vi.mocked(readRestStackMembership).mockRejectedValue(error);
    const result = await stackedFailure(ctx, 404);
    expect(result?.details.message).toContain(
      `unavailable (404). The PR is not merged; its request outcome is unknown and no duplicate was submitted. Shepherd could not verify native-stack membership: ${expected}`,
    );
    expect(result?.details.message).not.toContain("stack-read access");
  });
});

describe("keepRefusedFallback", () => {
  it("retires a refused fallback only for a confirmed standalone PR", async () => {
    vi.mocked(readRestStackMembership).mockResolvedValue(null);
    await expect(keepRefusedFallback(ctx, 403)).resolves.toBe(false);
    vi.mocked(readRestStackMembership).mockResolvedValue(stack);
    await expect(keepRefusedFallback(ctx, 403)).resolves.toBe(true);
    vi.mocked(readRestStackMembership).mockRejectedValue(new TypeError("fetch failed"));
    await expect(keepRefusedFallback(ctx, 403)).resolves.toBe(true);
  });
});

describe("supersedeRefusal", () => {
  it("decides a replacement from membership alone", async () => {
    vi.mocked(readRestStackMembership).mockResolvedValue(null);
    await expect(supersedeRefusal(102, repo)).resolves.toBeNull();
    vi.mocked(readRestStackMembership).mockResolvedValue(stack);
    await expect(supersedeRefusal(102, repo)).resolves.toContain("belongs to a native stack");
  });

  it("keeps a failed lookup an error, with its exit code, and asks to reconcile", async () => {
    const lookup = new GitHubRequestError("unavailable", { status: 502 });
    vi.mocked(readRestStackMembership).mockRejectedValue(lookup);
    const refusal = supersedeRefusal(102, repo);
    await expect(refusal).rejects.toBeInstanceOf(GitHubRequestError);
    await expect(refusal).rejects.toMatchObject({
      status: 502,
      exitCode: lookup.exitCode,
      cause: lookup,
    });
    await expect(refusal).rejects.toThrow(/HTTP 502.*reconcile the persisted request/);
  });

  it("rethrows a lookup failure that is not a GitHub request error", async () => {
    vi.mocked(readRestStackMembership).mockRejectedValue(new TypeError("fetch failed"));
    await expect(supersedeRefusal(102, repo)).rejects.toThrow("fetch failed");
  });
});
