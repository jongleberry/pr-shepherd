import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addPrShepherdMarker } from "../comments/marker.mts";
import { markThreadCommentCounts } from "../comments/thread-count-markers.mts";
import { loadSeenMap, markReplySeen, markSeen } from "../state/seen-comments.mts";
import { threadTranscriptBody } from "../threads/transcript.mts";
import type { ReviewThread } from "../types.mts";
import type { RawSummaryPr } from "./poll-summary-raw.mts";

vi.mock("../classify/loader.mts", () => ({ loadClassifyRules: vi.fn().mockResolvedValue([]) }));
import { evaluatePollSummaryReview } from "./poll-summary-review.mts";

const KEY = { owner: "owner", repo: "repo", pr: 42 };
const WINDOW = 5;
const discussion = ["Please fix this", "Which case?", "The empty one", "Looking", "Any update?"];
const handled = [...discussion, "Fixed in the last push"];
const lateReply = "This still fails on an empty list";
const hiddenNotice = "Review rate limit exceeded";

let stateDir: string;

beforeEach(async () => {
  stateDir = await mkdtemp(join(tmpdir(), "shepherd-late-reply-"));
  vi.stubEnv("PR_SHEPHERD_STATE_DIR", stateDir);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(stateDir, { recursive: true, force: true });
});

function thread(bodies: string[]): ReviewThread {
  return {
    id: "thread",
    isResolved: true,
    isOutdated: false,
    path: "src/example.mts",
    line: 1,
    startLine: null,
    author: "reviewer",
    authorType: "User",
    body: bodies[0]!,
    url: "",
    comments: bodies.map((body, index) => ({
      id: `comment-${index}`,
      isMinimized: false,
      author: "reviewer",
      authorType: "User",
      body,
      url: "",
      createdAtUnix: 1,
    })),
  };
}

/** What the compact query returns: the first comments, and GitHub's count of all of them. */
async function summaryActionable(bodies: string[]): Promise<number | undefined> {
  const empty = { totalCount: 0, nodes: [], pageInfo: { hasPreviousPage: false } };
  const raw = {
    comments: empty,
    reviews: empty,
    reviewThreads: {
      totalCount: 1,
      pageInfo: { hasPreviousPage: false },
      nodes: [
        {
          id: "thread",
          isResolved: true,
          isOutdated: false,
          path: "src/example.mts",
          comments: {
            totalCount: bodies.length,
            pageInfo: { hasPreviousPage: bodies.length > WINDOW },
            nodes: bodies.slice(0, WINDOW).map((body, index) => ({
              id: `comment-${index}`,
              body,
              author: { login: "reviewer", __typename: "User" },
            })),
          },
        },
      ],
    },
  } as unknown as RawSummaryPr;
  return (await evaluatePollSummaryReview(raw, await loadSeenMap(KEY), true)).review.actionable;
}

const show = (bodies: string[]) => markSeen(KEY, "thread", threadTranscriptBody(thread(bodies)));

describe("a reply added to a long resolved thread after it was seen", () => {
  it("counts as review work until the one-PR check shows it", async () => {
    await show(handled);
    await markThreadCommentCounts(KEY, [thread(handled)], [thread(handled)]);
    expect(await summaryActionable(handled)).toBeUndefined();

    const replied = [...handled, lateReply];
    expect(await summaryActionable(replied)).toBe(1);

    // A tick that holds the edited thread back leaves its marker alone, so it stays work.
    await markThreadCommentCounts(KEY, [thread(replied)], [thread(replied)]);
    expect(await summaryActionable(replied)).toBe(1);

    await show(replied);
    await markThreadCommentCounts(KEY, [thread(replied)], [thread(replied)]);
    expect(await summaryActionable(replied)).toBeUndefined();
  });

  it("settles after one full read when a rule hides the reply", async () => {
    await show(handled);
    await markThreadCommentCounts(KEY, [thread(handled)], [thread(handled)]);

    const fetched = [...handled, hiddenNotice];
    expect(await summaryActionable(fetched)).toBe(1);

    await markThreadCommentCounts(KEY, [thread(handled)], [thread(fetched)]);
    expect(await summaryActionable(fetched)).toBeUndefined();
  });

  it("settles after one full read when Shepherd wrote the reply", async () => {
    await show(handled);
    await markThreadCommentCounts(KEY, [thread(handled)], [thread(handled)]);

    const reply = addPrShepherdMarker("Fixed in the latest commit.");
    const replied = [...handled, reply];
    const transcript = (bodies: string[]) => threadTranscriptBody(thread(bodies));
    await markReplySeen(KEY, "thread", transcript(handled), transcript(replied), reply);
    expect(await summaryActionable(replied)).toBe(1);

    await markThreadCommentCounts(KEY, [thread(replied)], [thread(replied)]);
    expect(await summaryActionable(replied)).toBeUndefined();
  });

  it("starts counting a marker that has no count on the next full read", async () => {
    await show(handled);
    expect(await summaryActionable([...handled, lateReply])).toBeUndefined();

    await markThreadCommentCounts(KEY, [thread(handled)], [thread(handled)]);
    expect(await summaryActionable([...handled, lateReply])).toBe(1);
  });

  it("records nothing for a thread that was never shown", async () => {
    await markThreadCommentCounts(KEY, [thread(handled)], [thread(handled)]);
    expect((await loadSeenMap(KEY)).size).toBe(0);
  });
});
