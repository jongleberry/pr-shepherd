import { describe, expect, it } from "vitest";
import { parseMergeRequestedAt } from "./batch-parsers-rules.mts";
import { dropNullNodes } from "./null-nodes.mts";

const ENABLED = "2026-08-27T12:00:00Z";
const QUEUED = "2026-08-27T13:00:00Z";
const unix = (iso: string) => Date.parse(iso) / 1000;
const entry = { position: 1, state: "QUEUED", estimatedTimeToMerge: null, enqueuedAt: QUEUED };

describe("parseMergeRequestedAt", () => {
  it("uses the enable time of an active auto-merge request", () => {
    const autoMergeRequest = { enabledAt: ENABLED, mergeMethod: "SQUASH" };
    expect(parseMergeRequestedAt({ autoMergeRequest })).toBe(unix(ENABLED));
  });

  it("dates a queue entry auto-merge created from when auto-merge was enabled", () => {
    const autoMergeHistory = {
      nodes: [{ __typename: "AutoSquashEnabledEvent", createdAt: ENABLED }],
    };
    expect(parseMergeRequestedAt({ mergeQueueEntry: entry, autoMergeHistory })).toBe(unix(ENABLED));
  });

  it.each(["AutoMergeDisabledEvent", "RemovedFromMergeQueueEvent"])(
    "dates an entry after %s from the enqueue",
    (__typename) => {
      const autoMergeHistory = { nodes: [{ __typename }] };
      expect(parseMergeRequestedAt({ mergeQueueEntry: entry, autoMergeHistory })).toBe(
        unix(QUEUED),
      );
    },
  );

  it("is unknown when the latest event was unreadable, without holding readiness", () => {
    const raw = { mergeQueueEntry: entry, autoMergeHistory: { nodes: [null] } };
    expect(dropNullNodes(raw)).toBeUndefined();
    expect(parseMergeRequestedAt(raw as never)).toBeNull();
  });

  it("is unknown without a request or an enqueue time", () => {
    expect(parseMergeRequestedAt({})).toBeNull();
    expect(
      parseMergeRequestedAt({ mergeQueueEntry: { ...entry, enqueuedAt: undefined } }),
    ).toBeNull();
  });
});
