import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockRead } = vi.hoisted(() => ({ mockRead: vi.fn() }));
vi.mock("../github/reply-recovery-read.mts", () => ({ readReplyRecoveryEvidence: mockRead }));

import { findExistingReplies } from "./existing-reply-scan.mts";
import { addPrShepherdMarker } from "./marker.mts";

const ctx = { repo: { owner: "o", name: "r" }, pr: 1 };
const message = "Fixed in abc123.";

function evidence(body: string, author: string | null, viewer = "bot") {
  return { viewer, comments: [{ id: "c", body, author }] };
}

beforeEach(() => {
  mockRead.mockReset();
  vi.stubEnv("CLAUDE_CODE_REMOTE", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("findExistingReplies", () => {
  it("does nothing with no ids", async () => {
    expect(await findExistingReplies(ctx, [], message)).toEqual({
      found: [],
      inDraft: [],
      stranded: [],
    });
    expect(mockRead).not.toHaveBeenCalled();
  });

  it("adopts threads whose last comment is this reply from the viewer", async () => {
    mockRead.mockResolvedValue(
      new Map([
        ["T1", evidence(addPrShepherdMarker(message), "BOT")],
        ["T2", evidence("someone else's note", "bot")],
        ["T3", evidence(addPrShepherdMarker(message), "human")],
        ["T4", evidence(addPrShepherdMarker(message), null)],
      ]),
    );
    expect(await findExistingReplies(ctx, ["T1", "T2", "T3", "T4", "T5"], message)).toEqual({
      found: ["T1"],
      inDraft: [],
      stranded: [],
    });
  });

  it("batches in tens and survives a failed read", async () => {
    const ids = Array.from({ length: 11 }, (_, i) => `T${i}`);
    mockRead
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(new Map([["T10", evidence(addPrShepherdMarker(message), "bot")]]));
    expect(await findExistingReplies(ctx, ids, message)).toEqual({
      found: ["T10"],
      inDraft: [],
      stranded: [],
    });
    expect(mockRead).toHaveBeenCalledTimes(2);
  });

  // Issue 967: a reply left pending outside any pending review is not delivered: send it again.
  it("returns a stranded reply apart from found and in-draft ones", async () => {
    mockRead.mockResolvedValueOnce(
      new Map([
        [
          "T1",
          {
            viewer: "bot",
            comments: [
              { id: "c1", body: addPrShepherdMarker(message), author: "bot", stranded: true },
            ],
          },
        ],
      ]),
    );
    expect(await findExistingReplies(ctx, ["T1"], message)).toEqual({
      found: [],
      inDraft: [],
      stranded: [{ threadId: "T1", commentId: "c1" }],
    });
  });
});
