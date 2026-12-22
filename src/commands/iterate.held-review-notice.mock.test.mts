import { describe, expect, it } from "vitest";
import {
  defaultConfig,
  makeOpts,
  makeReport,
  makeReview,
  mockLoadConfig,
  mockRunCheck,
  registerIterateHooks,
} from "../../test-helpers/commands/iterate-test-support.mts";
import { makeThread } from "../../test-helpers/commands/iterate-thread-test-support.mts";
import { formatIterateResult } from "../cli/iterate-formatter.mts";
import { projectIterateLean } from "../cli/iterate-lean.mts";
import { hasSeen, markSeen } from "../state/seen-comments.mts";
import type { ReviewThread, ShepherdReport } from "../types.mts";
import { runIterate } from "./iterate/index.mts";

registerIterateHooks();

const key = { owner: "owner", repo: "repo", pr: 42 };
const url = "https://github.com/owner/repo/pull/42#discussion_r1";
const reply = (id: string) => ({
  id,
  author: "alice",
  authorType: "User" as const,
  body: `body of ${id}`,
  url,
  createdAtUnix: 1,
});

function queued(threads: ReviewThread[], over: Partial<ShepherdReport> = {}) {
  mockRunCheck.mockResolvedValue(
    makeReport({
      status: "UNRESOLVED_COMMENTS",
      mergeQueue: { enabled: true, inQueue: true },
      threads: {
        actionable: threads,
        resolutionOnly: [],
        autoResolved: [],
        autoResolveErrors: [],
        firstLook: [],
      },
      ...over,
    }),
  );
}

async function newItems(opts: Parameters<typeof makeOpts>[0] = {}) {
  const result = await runIterate(makeOpts({ merge: true, ...opts }));
  expect(result.action).toBe("wait");
  return result.action === "wait" ? result.newHeldItems : undefined;
}

describe("runIterate — new review work held while queued", () => {
  it("names a new thread once, in both formats, without marking it seen", async () => {
    queued([makeThread({ author: "alice", url })]);
    const result = await runIterate(makeOpts({ merge: true }));
    const item = { kind: "thread", id: "thread-1", author: "alice", url };
    expect(projectIterateLean(result)).toMatchObject({ action: "wait", newHeldItems: [item] });
    expect(formatIterateResult(result)).toContain(`- thread [\`thread-1\`](${url}) (@alice)`);
    expect(await hasSeen(key, "thread-1")).toBe(false);

    expect(await newItems()).toBeUndefined();
  });

  it("names a reply to a thread it already named", async () => {
    queued([makeThread({ id: "thread-2", comments: [reply("PRRC_1")] })]);
    expect(await newItems()).toMatchObject([{ id: "PRRC_1" }]);
    queued([makeThread({ id: "thread-2", comments: [reply("PRRC_1"), reply("PRRC_2")] })]);
    expect(await newItems()).toMatchObject([{ id: "PRRC_2" }]);
  });

  it("names a new changes-requested review", async () => {
    queued([], {
      changesRequestedReviews: [{ ...makeReview("PRR_1", "User", "body"), author: "alice", url }],
    });
    expect(await newItems()).toEqual([{ kind: "review", id: "PRR_1", author: "alice", url }]);
  });

  it("names a review summary edited since the caller read it", async () => {
    await markSeen(key, "PRR_3", "original body");
    queued([], { editedSummaries: [makeReview("PRR_3", "User", "edited body")] });
    expect(await newItems()).toMatchObject([{ kind: "review", id: "PRR_3" }]);
  });

  it("names an approval only when approvals count as held work", async () => {
    const approval = makeReview("PRR_4", "User", "one more thing");
    queued([makeThread({ id: "thread-5" })], { approvedReviews: [approval] });
    expect(await newItems()).toMatchObject([{ id: "thread-5" }]);

    mockLoadConfig.mockReturnValue(defaultConfig({ iterate: { "minimize-approvals": true } }));
    queued([], { approvedReviews: [approval] });
    expect(await newItems()).toMatchObject([{ kind: "review", id: "PRR_4" }]);
  });

  it("skips a bot review shown before, which comes back without its body", async () => {
    await markSeen(key, "PRR_2", "original body");
    queued([], {
      changesRequestedReviews: [{ ...makeReview("PRR_2", "Bot", ""), staleBotCr: true }],
    });
    expect(await newItems()).toBeUndefined();
  });

  it("skips an item the caller read before the PR was queued", async () => {
    const thread = makeThread({ id: "thread-3" });
    await markSeen(key, thread.id, thread.body);
    queued([thread]);
    expect(await newItems()).toBeUndefined();
  });

  it("leaves the record to the poll loop, which may discard the tick", async () => {
    queued([makeThread({ id: "thread-4" })]);
    expect(await newItems({ deferEditedCommentMarkers: true })).toHaveLength(1);
    expect(await newItems()).toHaveLength(1);
  });
});
