import { beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubRequestError } from "../github/errors.mts";
import { EXIT, ShepherdError } from "../exit-codes.mts";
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
    [new GitHubRequestError("Malformed stack", { status: 200 }), false],
    [new TypeError("fetch failed"), false],
    ["socket closed", false],
    [new GitHubRequestError("Service Unavailable", { status: 503, retryAfterSeconds: 30 }), false],
    [new GitHubRequestError("secondary rate limit", { status: 403, retryAfterSeconds: 60 }), false],
    [
      new GitHubRequestError("Repository not enabled for this session", {
        status: 403,
        responseMessage: "Repository not enabled for this session",
      }),
      false,
    ],
    [new GitHubRequestError("Resource not accessible", { status: 403 }), true],
    [new GitHubRequestError("Not Found", { status: 404 }), true],
  ])("reports the lookup's own error text: %s", async (error, access) => {
    vi.mocked(readRestStackMembership).mockRejectedValue(error);
    const result = await stackedFailure(ctx, 404);
    const text = error instanceof Error ? error.message : String(error);
    expect(result?.details.message).toContain(
      `unavailable (404). The PR is not merged; its request outcome is unknown and no duplicate was submitted. Shepherd could not verify native-stack membership: the stack lookup failed (${text}).`,
    );
    expect(result?.details.message?.includes("stack-read access")).toBe(access);
  });
});

describe("keepRefusedFallback", () => {
  const refused = new GitHubRequestError("Head branch was modified", { status: 409 });

  it("retires a refused fallback only for a confirmed standalone PR", async () => {
    vi.mocked(readRestStackMembership).mockResolvedValue(null);
    await expect(keepRefusedFallback(ctx, refused)).resolves.toBeNull();
    vi.mocked(readRestStackMembership).mockResolvedValue(stack);
    await expect(keepRefusedFallback(ctx, refused)).resolves.toContain(
      "now belongs to a native stack",
    );
  });

  it("names the lookup failure that kept the record", async () => {
    vi.mocked(readRestStackMembership).mockRejectedValue(new TypeError("fetch failed"));
    await expect(keepRefusedFallback(ctx, refused)).resolves.toContain(
      "could not verify native-stack membership: the stack lookup failed (fetch failed).",
    );
  });

  it("keeps the record after a stack refusal even when membership then reads standalone", async () => {
    vi.mocked(readRestStackMembership).mockResolvedValue(null);
    const stackRefusal = new GitHubRequestError("405", {
      status: 405,
      responseMessage: '{"message":"Pull request in a stack must be merged asynchronously"}',
    });
    await expect(keepRefusedFallback(ctx, stackRefusal)).resolves.toContain(
      "was in a native stack",
    );
    const methodRefusal = new GitHubRequestError("405", {
      status: 405,
      responseMessage: '{"message":"Merge commits are not allowed on this repository."}',
    });
    await expect(keepRefusedFallback(ctx, methodRefusal)).resolves.toBeNull();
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
    await expect(refusal).rejects.toThrow(/unavailable.*reconcile the persisted request/);
  });

  it("adds the reconciliation step to a transport failure and keeps it as the cause", async () => {
    const lookup = new TypeError("fetch failed");
    vi.mocked(readRestStackMembership).mockRejectedValue(lookup);
    const refusal = supersedeRefusal(102, repo);
    await expect(refusal).rejects.not.toBeInstanceOf(ShepherdError);
    await expect(refusal).rejects.toMatchObject({ cause: lookup });
    await expect(refusal).rejects.toThrow(/fetch failed.*reconcile the persisted request/);
  });

  it("keeps a Shepherd error's exit code", async () => {
    const lookup = new ShepherdError("deadline exceeded", EXIT.UNAVAILABLE);
    vi.mocked(readRestStackMembership).mockRejectedValue(lookup);
    const refusal = supersedeRefusal(102, repo);
    await expect(refusal).rejects.toMatchObject({ exitCode: EXIT.UNAVAILABLE, cause: lookup });
    await expect(refusal).rejects.toThrow(/deadline exceeded.*reconcile the persisted request/);
  });
});
