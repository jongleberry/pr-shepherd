import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../github/client.mts", () => ({ getCurrentPrNumber: vi.fn(), getRepoInfo: vi.fn() }));
vi.mock("../github/review-items.mts", () => ({ fetchReviewItems: vi.fn() }));

import { formatShowResult } from "../cli/show-formatter.mts";
import { EXIT } from "../exit-codes.mts";
import { getCurrentPrNumber, getRepoInfo } from "../github/client.mts";
import { fetchReviewItems } from "../github/review-items.mts";
import type { ShownItem } from "../types/show.mts";
import { runShow } from "./show.mts";

const REPO = { owner: "owner", name: "repo" };
const OPTS = { format: "text" as const, ids: ["rest-thread-1"] };
const mockFetch = vi.mocked(fetchReviewItems);

describe("runShow without a PR argument", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getRepoInfo).mockResolvedValue(REPO);
  });

  it("reads the current branch's PR, and leaves an unknown thread state and location out", async () => {
    vi.mocked(getCurrentPrNumber).mockResolvedValue(42);
    const thread: ShownItem = {
      type: "thread",
      id: "rest-thread-1",
      path: null,
      line: null,
      startLine: null,
      url: "https://example/1",
      comments: [
        { id: "PRRC_1", author: "alice", authorType: "User", url: "https://example/1", body: "hi" },
      ],
    };
    mockFetch.mockResolvedValue([thread]);

    const result = await runShow(OPTS);

    expect(mockFetch).toHaveBeenCalledWith(42, REPO, ["rest-thread-1"]);
    expect(result).toEqual({ pr: 42, repo: "owner/repo", items: [thread] });
    expect(formatShowResult(result)).toBe(
      [
        "# owner/repo#42 review items",
        "## [`threadId=rest-thread-1`](https://example/1) — `(no location)`",
        "#### [commentId=PRRC_1](https://example/1) (@alice)",
        "> hi",
      ].join("\n\n"),
    );
  });

  it("fails before reading items when the branch has no open PR", async () => {
    vi.mocked(getCurrentPrNumber).mockResolvedValue(null);

    await expect(runShow(OPTS)).rejects.toMatchObject({ exitCode: EXIT.UNAVAILABLE });
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
