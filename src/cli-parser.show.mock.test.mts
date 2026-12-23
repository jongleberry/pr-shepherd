import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./github/review-items.mts", () => ({ fetchReviewItems: vi.fn() }));

import { getStdout, registerHooks, stderrSpy } from "../test-helpers/cli-parser.test-support.mts";
import { main } from "./cli-parser.mts";
import { EXIT } from "./exit-codes.mts";
import { fetchReviewItems } from "./github/review-items.mts";
import type { ShownItem } from "./types/show.mts";

registerHooks();

const mockFetch = vi.mocked(fetchReviewItems);
const PR = "https://github.com/owner/repo/pull/42";
const LONG = `start\n\n${"middle ".repeat(1_000)}\n\nend`;
const THREAD: ShownItem = {
  type: "thread",
  id: "PRRT_1",
  isResolved: false,
  isOutdated: true,
  path: "src/foo.ts",
  line: 5,
  startLine: 3,
  url: "https://example/1",
  comments: [
    { id: "PRRC_1", author: "alice", authorType: "User", url: "https://example/1", body: LONG },
    {
      id: "PRRC_2",
      author: "bob",
      authorType: "User",
      isMinimized: true,
      url: "https://example/3",
      body: "off topic",
    },
  ],
};
const REVIEW: ShownItem = {
  type: "review",
  id: "PRR_1",
  state: "CHANGES_REQUESTED",
  author: "bot",
  authorType: "Bot",
  isMinimized: true,
  url: "https://example/2",
  body: "please fix",
};

const show = (...args: string[]) => main(["node", "shepherd", "show", ...args]);

describe("show", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("prints full bodies that a tick would cap", async () => {
    mockFetch.mockResolvedValue([THREAD, REVIEW]);

    await show(PR, "--ids", "PRRT_1,PRR_1,PRRT_1");

    expect(mockFetch).toHaveBeenCalledWith(42, { owner: "owner", name: "repo" }, [
      "PRRT_1",
      "PRR_1",
    ]);
    const out = getStdout();
    expect(out).toContain(
      "## [`threadId=PRRT_1`](https://example/1) — `src/foo.ts:3-5` [status: unresolved, outdated]",
    );
    expect(out).toContain("#### [commentId=PRRC_1](https://example/1) (@alice)\n\n> start");
    expect(out).toContain(
      "#### [commentId=PRRC_2](https://example/3) (@bob) [status: minimized]\n\n> off topic",
    );
    expect(out).toContain("middle ".repeat(1_000).trimEnd());
    expect(out).not.toContain("chars elided");
    expect(out).toContain(
      "## [`reviewId=PRR_1`](https://example/2) (@bot · Bot) [status: CHANGES_REQUESTED, minimized]\n\n> please fix",
    );
    expect(process.exitCode).toBeUndefined();
  });

  it.each(["text", "json"])(
    "prints what it found and exits 69 for a missing ID (%s)",
    async (format) => {
      mockFetch.mockResolvedValue([REVIEW, null]);

      await show(PR, "--ids=PRR_1,gone", "--format", format);

      expect(process.exitCode).toBe(EXIT.UNAVAILABLE);
      if (format === "json") {
        expect(JSON.parse(getStdout())).toEqual({
          pr: 42,
          repo: "owner/repo",
          items: [REVIEW],
          notFound: ["gone"],
        });
      } else {
        expect(getStdout()).toContain("> please fix");
        expect(getStdout()).toContain("## Not found on this PR\n\n- `gone`");
      }
    },
  );

  it.each([
    ["no --ids", [PR], "--ids is required"],
    ["space-separated IDs", [PR, "--ids", "A", "B"], 'unexpected argument "B"'],
    ["an unknown flag", [PR, "--thread-ids", "A"], 'unknown flag "--thread-ids"'],
  ])("refuses %s before reading GitHub", async (_label, args, message) => {
    await show(...args);
    expect(process.exitCode).toBe(EXIT.USAGE);
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining(message));
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("refuses more IDs than one GitHub lookup takes", async () => {
    const ids = Array.from({ length: 101 }, (_, i) => `ID_${i}`).join(",");
    await expect(show(PR, "--ids", ids)).rejects.toMatchObject({ exitCode: EXIT.USAGE });
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
