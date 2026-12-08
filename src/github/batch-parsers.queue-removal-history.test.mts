import { describe, expect, it } from "vitest";
import { makeRawPr } from "../../test-helpers/github/batch-fixtures.mts";
import { parseRawPr } from "./batch-parsers.mts";
import type { RawPr } from "./batch-raw-types.mts";

function parse(raw: ReturnType<typeof makeRawPr>) {
  return parseRawPr(raw as unknown as RawPr, [], [], [], [], [], []);
}

describe("parseRawPr - queue removal history", () => {
  it("parses the queue commit parents of each recent removal", () => {
    const raw = makeRawPr({
      mergeQueueRemovalTimes: {
        nodes: [
          {
            createdAt: "2026-08-27T11:00:00Z",
            beforeCommit: { oid: "q1", parents: { nodes: [{ oid: "tip" }, { oid: "head" }] } },
          },
          { createdAt: "2026-08-27T12:00:00Z", beforeCommit: null },
          {
            createdAt: "2026-08-27T13:00:00Z",
            beforeCommit: {
              oid: "q3",
              parents: { nodes: [{ oid: "tip" }], pageInfo: { hasNextPage: true } },
            },
          },
        ],
      },
    });

    const data = parse(raw);
    expect(data.mergeQueueRemovalHistory).toEqual([
      { createdAtUnix: 1_787_828_400, parentOids: ["tip", "head"] },
      { createdAtUnix: 1_787_832_000 },
      { createdAtUnix: 1_787_835_600 },
    ]);
    expect(data.mergeQueueRemovalHistoryIncomplete).toBeUndefined();
  });

  it("marks the removal history incomplete when an event was unreadable", () => {
    const raw = makeRawPr({
      mergeQueueRemovalTimes: {
        nodes: [{ createdAt: "2026-08-27T11:00:00Z" }],
        pageInfo: { hasNextPage: true },
      },
    });

    expect(parse(raw).mergeQueueRemovalHistoryIncomplete).toBe(true);
  });
});
