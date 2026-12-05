import { describe, expect, it } from "vitest";
import { parseRawEventTimes } from "./event-times.mts";
import type { RawPr, RawComment, RawThread } from "./batch-raw-types.mts";
import { makeRawPr } from "../../test-helpers/github/batch-fixtures.mts";

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const suitePage = (hasNextPage: boolean, nodes: Array<{ createdAt: string }>) => ({
  commits: { nodes: [{ commit: { checkSuites: { pageInfo: { hasNextPage }, nodes } } }] },
});
const pr = (over: Record<string, unknown> = {}) =>
  makeRawPr({
    ...suitePage(false, [
      { createdAt: "2026-01-01T00:00:00Z" },
      { createdAt: "2026-01-02T00:00:00Z" },
    ]),
    headRefForcePushes: { nodes: [] },
    readyForReviewEvents: { nodes: [] },
    ...over,
  }) as unknown as RawPr;

describe("parseRawEventTimes", () => {
  it("takes the newest head suite or force-push as the push time", () => {
    expect(parseRawEventTimes(pr(), [], [], []).lastPushAtUnix).toBe(at("2026-01-02T00:00:00Z"));
    const forced = pr({ headRefForcePushes: { nodes: [{ createdAt: "2026-01-03T00:00:00Z" }] } });
    expect(parseRawEventTimes(forced, [], [], []).lastPushAtUnix).toBe(at("2026-01-03T00:00:00Z"));
  });

  it("leaves the push unknown without a suite or force-push, or on an incomplete suite page", () => {
    const empty = pr(suitePage(false, []));
    expect(parseRawEventTimes(empty, [], [], [])).not.toHaveProperty("lastPushAtUnix");
    const paged = pr(suitePage(true, [{ createdAt: "2026-01-02T00:00:00Z" }]));
    expect(parseRawEventTimes(paged, [], [], [])).not.toHaveProperty("lastPushAtUnix");
  });

  it("counts minimized comments, outdated threads and every review state", () => {
    const comment = { createdAt: "2026-02-01T00:00:00Z", isMinimized: true } as RawComment;
    const thread = {
      isOutdated: true,
      isResolved: true,
      comments: { nodes: [{ createdAt: "2026-02-02T00:00:00Z" }] },
    } as unknown as RawThread;
    const review = { createdAt: "2026-02-03T00:00:00Z", isMinimized: true };
    const times = (...args: Parameters<typeof parseRawEventTimes>) =>
      parseRawEventTimes(...args).lastFeedbackAtUnix;
    expect(times(pr(), [], [comment], [])).toBe(at("2026-02-01T00:00:00Z"));
    expect(times(pr(), [thread], [comment], [])).toBe(at("2026-02-02T00:00:00Z"));
    expect(times(pr(), [thread], [comment], [review as never])).toBe(at("2026-02-03T00:00:00Z"));
    expect(times(pr(), [], [], [])).toBeUndefined();
  });

  it("distinguishes no ready-for-review event from an unread one", () => {
    expect(parseRawEventTimes(pr(), [], [], []).readyForReviewAtUnix).toBeNull();
    const event = pr({ readyForReviewEvents: { nodes: [{ createdAt: "2026-03-01T00:00:00Z" }] } });
    expect(parseRawEventTimes(event, [], [], []).readyForReviewAtUnix).toBe(
      at("2026-03-01T00:00:00Z"),
    );
    expect(
      parseRawEventTimes(pr({ readyForReviewEvents: undefined }), [], [], []),
    ).not.toHaveProperty("readyForReviewAtUnix");
  });
});
