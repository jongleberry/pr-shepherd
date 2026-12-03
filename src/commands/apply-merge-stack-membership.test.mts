import { beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubRequestError } from "../github/errors.mts";
import { readRestStackMembership } from "../github/rest-stack-read.mts";
import { updateMergeRequestStatusLocked } from "../state/merge-request-claim.mts";
import type { RestMergeOptions } from "../github/rest-merge.mts";
import { mergeResultFactory } from "./apply-merge-output.mts";
import { retainRefusedFallback, stackedFailure } from "./apply-merge-stack-membership.mts";
import type { ResumeContext } from "./apply-merge-resume.mts";

vi.mock("../github/rest-stack-read.mts", () => ({ readRestStackMembership: vi.fn() }));
vi.mock("../state/merge-request-claim.mts", () => ({ updateMergeRequestStatusLocked: vi.fn() }));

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
const refusal = new GitHubRequestError("refused", { status: 405 });
const stack = { number: 42, node_id: "STACK_42", base: { ref: "main" }, pull_requests: [] };

beforeEach(() => {
  vi.mocked(readRestStackMembership).mockReset();
  vi.mocked(updateMergeRequestStatusLocked).mockReset().mockResolvedValue(true);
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
    ["socket closed", "the stack lookup failed (socket closed). Retry"],
  ])("names a lookup failure that carries no HTTP error status: %s", async (error, expected) => {
    vi.mocked(readRestStackMembership).mockRejectedValue(error);
    const result = await stackedFailure(ctx, 404);
    expect(result?.details.message).toContain(
      `unavailable (404). The PR is not merged; its request outcome is unknown and no duplicate was submitted. Shepherd could not verify native-stack membership: ${expected}`,
    );
    expect(result?.details.message).not.toContain("stack-read access");
  });
});

describe("retainRefusedFallback", () => {
  it("keeps the sent marker until membership is read", async () => {
    const order: string[] = [];
    vi.mocked(updateMergeRequestStatusLocked).mockImplementation(
      async (_key, _existing, update) => {
        order.push("marker");
        expect(update({ ...ctx.existing, syncMergeSent: true })).not.toHaveProperty(
          "syncMergeSent",
        );
        return true;
      },
    );
    vi.mocked(readRestStackMembership).mockImplementation(async () => {
      order.push("membership");
      return stack;
    });
    await expect(retainRefusedFallback(ctx, 403, refusal)).resolves.toMatchObject({
      status: "failed",
      uncertain: true,
    });
    expect(order).toEqual(["membership", "marker"]);
  });

  it("lets a standalone PR's refusal retire the record without releasing the marker first", async () => {
    vi.mocked(readRestStackMembership).mockResolvedValue(null);
    await expect(retainRefusedFallback(ctx, 403, refusal)).resolves.toBeUndefined();
    // A released marker would let a concurrent run claim another fallback before retirement.
    expect(updateMergeRequestStatusLocked).not.toHaveBeenCalled();
  });

  it("keeps the record and its marker when the lock stays busy", async () => {
    vi.mocked(readRestStackMembership).mockResolvedValue(stack);
    vi.mocked(updateMergeRequestStatusLocked).mockResolvedValue(false);
    const result = await retainRefusedFallback(ctx, 403, refusal);
    expect(result).toMatchObject({ status: "failed", uncertain: true });
    expect(result?.details.message).toContain("refused the synchronous fallback (HTTP 405)");
    expect(result?.details.message).toContain("sent marker were kept");
    expect(result?.details.message).toContain("pr-shepherd admin clean pr 102");
  });
});
