import { describe, expect, it, vi } from "vitest";
import {
  registerHooks,
  BASE_OPTS,
  mockApplyResolveOptions,
  mockFetchReplyThreadTranscripts,
} from "../../test-helpers/commands/resolve.test-support.mts";
import { withPrFileLock } from "../state/pr-file-lock.mts";
import { runResolveMutate } from "./resolve.mts";
import type { ResolveResult } from "../comments/resolve.mts";

vi.mock("../state/pr-file-lock.mts", { spy: true });

registerHooks();

// Issue 964: parallel `apply review` calls with replies opened reviews side by side, and GitHub
// left some of them pending. Calls with replies on one PR now run one at a time.
const empty = (): ResolveResult => ({
  repliedThreads: [],
  resolvedThreads: [],
  minimizedComments: [],
  dismissedReviews: [],
  errors: [],
});

/** Makes each applyResolveOptions call wait until the test releases it. */
function gatedApply() {
  const started: string[] = [];
  const releases: Array<() => void> = [];
  mockApplyResolveOptions.mockImplementation(async (_pr, _repo, opts) => {
    started.push(opts.replyThreadIds?.[0] ?? opts.resolveThreadIds?.[0] ?? "");
    await new Promise<void>((resolve) => releases.push(resolve));
    return empty();
  });
  return { started, releases };
}

const until = (condition: () => boolean) => vi.waitFor(() => expect(condition()).toBe(true));

describe("runResolveMutate — one reply call at a time per PR", () => {
  it("starts a second call with replies only after the first one finishes", async () => {
    mockFetchReplyThreadTranscripts.mockResolvedValue(new Map());
    const { started, releases } = gatedApply();
    const first = runResolveMutate({ ...BASE_OPTS, replyThreadIds: ["t-1"], dismissMessage: "a" });
    await until(() => started.length === 1);
    const second = runResolveMutate({ ...BASE_OPTS, replyThreadIds: ["t-2"], dismissMessage: "b" });
    // The second call is in the lock's retry loop; give it two retries (200 ms each) to get past.
    await until(() => vi.mocked(withPrFileLock).mock.calls.length === 2);
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(started).toEqual(["t-1"]);
    releases[0]!();
    await first;
    await until(() => started.length === 2);
    expect(started).toEqual(["t-1", "t-2"]);
    releases[1]!();
    await second;
  });

  it("shares one lock between differently cased references to the same PR", async () => {
    mockFetchReplyThreadTranscripts.mockResolvedValue(new Map());
    const { started, releases } = gatedApply();
    const first = runResolveMutate({
      ...BASE_OPTS,
      targetRepository: { owner: "Acme", name: "Widgets" },
      prNumber: 42,
      replyThreadIds: ["t-1"],
      dismissMessage: "a",
    });
    await until(() => started.length === 1);
    const second = runResolveMutate({
      ...BASE_OPTS,
      targetRepository: { owner: "acme", name: "widgets" },
      prNumber: 42,
      replyThreadIds: ["t-2"],
      dismissMessage: "b",
    });
    await until(() => vi.mocked(withPrFileLock).mock.calls.length === 2);
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(started).toEqual(["t-1"]);
    releases[0]!();
    await first;
    await until(() => started.length === 2);
    releases[1]!();
    await second;
  });

  it("does not hold a call without replies behind one with replies", async () => {
    mockFetchReplyThreadTranscripts.mockResolvedValue(new Map());
    const { started, releases } = gatedApply();
    const replying = runResolveMutate({
      ...BASE_OPTS,
      replyThreadIds: ["t-1"],
      dismissMessage: "a",
    });
    await until(() => started.length === 1);
    const resolving = runResolveMutate({ ...BASE_OPTS, resolveThreadIds: ["t-9"] });
    await until(() => started.length === 2);
    releases[1]!();
    await resolving;
    releases[0]!();
    await replying;
  });

  it("sends nothing and lists every operation as pending when the lock stays busy", async () => {
    vi.mocked(withPrFileLock).mockImplementationOnce(async (_key, _file, _wait, _fn, onBusy) =>
      onBusy(),
    );
    const result = await runResolveMutate({
      ...BASE_OPTS,
      replyThreadIds: ["t-1"],
      resolveThreadIds: ["t-1"],
      minimizeCommentIds: ["c-1"],
      dismissReviewIds: ["r-1"],
      dismissMessage: "done",
    });
    expect(mockApplyResolveOptions).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      repliedThreads: [],
      unrepliedThreads: ["t-1"],
      unresolvedThreads: ["t-1"],
      unminimizedComments: ["c-1"],
      undismissedReviews: ["r-1"],
    });
    expect(result.errors[0]).toMatch(/^Nothing was sent: another `apply review`/);
    expect(result.instructions?.[0]).toContain("retry only the pending IDs");
  });
});
