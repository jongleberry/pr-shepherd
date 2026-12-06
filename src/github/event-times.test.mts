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
  it("takes the newest head suite, raised by a later force-push, as the push time", () => {
    expect(parseRawEventTimes(pr(), [], [], [], []).lastPushAtUnix).toBe(
      at("2026-01-02T00:00:00Z"),
    );
    const forced = pr({ headRefForcePushes: { nodes: [{ createdAt: "2026-01-03T00:00:00Z" }] } });
    expect(parseRawEventTimes(forced, [], [], [], []).lastPushAtUnix).toBe(
      at("2026-01-03T00:00:00Z"),
    );
  });

  it("raises the push to the PR's opening when its head was tested before the PR", () => {
    // Suites are per commit: a PR opened today on yesterday's tip reuses yesterday's suite.
    const opened = pr({ createdAt: "2026-01-05T00:00:00Z" });
    expect(parseRawEventTimes(opened, [], [], [], []).lastPushAtUnix).toBe(
      at("2026-01-05T00:00:00Z"),
    );
  });

  it("leaves the push unknown without a head suite, or on an incomplete suite page", () => {
    const empty = pr(suitePage(false, []));
    expect(parseRawEventTimes(empty, [], [], [], [])).not.toHaveProperty("lastPushAtUnix");
    // The latest force-push may have produced an earlier head, so it alone dates nothing.
    const forcedOnly = pr({
      ...suitePage(false, []),
      headRefForcePushes: { nodes: [{ createdAt: "2026-01-03T00:00:00Z" }] },
    });
    expect(parseRawEventTimes(forcedOnly, [], [], [], [])).not.toHaveProperty("lastPushAtUnix");
    const paged = pr(suitePage(true, [{ createdAt: "2026-01-02T00:00:00Z" }]));
    expect(parseRawEventTimes(paged, [], [], [], [])).not.toHaveProperty("lastPushAtUnix");
    // dropNullNodes marks a dropped force-push this way; the unread one may date the head.
    const unreadForce = pr({ headRefForcePushes: { nodes: [], pageInfo: { hasNextPage: true } } });
    expect(parseRawEventTimes(unreadForce, [], [], [], [])).not.toHaveProperty("lastPushAtUnix");
  });

  it("counts minimized comments, outdated threads and every review state", () => {
    const comment = {
      body: "",
      createdAt: "2026-02-01T00:00:00Z",
      isMinimized: true,
    } as RawComment;
    const thread = {
      isOutdated: true,
      isResolved: true,
      comments: { nodes: [{ body: "", createdAt: "2026-02-02T00:00:00Z" }] },
    } as unknown as RawThread;
    const review = { body: "Nit.", createdAt: "2026-02-03T00:00:00Z", isMinimized: true };
    const times = (...args: Parameters<typeof parseRawEventTimes>) =>
      parseRawEventTimes(...args).lastFeedbackAtUnix;
    expect(times(pr(), [], [comment], [], [])).toBe(at("2026-02-01T00:00:00Z"));
    expect(times(pr(), [thread], [comment], [], [])).toBe(at("2026-02-02T00:00:00Z"));
    expect(times(pr(), [thread], [comment], [review as never], [])).toBe(
      at("2026-02-03T00:00:00Z"),
    );
    expect(times(pr(), [], [], [], [])).toBeUndefined();
  });

  it("dates a submitted pending review and its comments by submission, not creation", () => {
    const comment = {
      body: "",
      createdAt: "2026-02-01T00:00:00Z",
      publishedAt: "2026-02-05T00:00:00Z",
      pullRequestReview: { id: "R1" },
    };
    const thread = { comments: { nodes: [comment] } } as unknown as RawThread;
    const review = {
      body: "See inline.",
      createdAt: "2026-02-01T00:00:00Z",
      submittedAt: "2026-02-06T00:00:00Z",
    };
    const feedback = (...args: Parameters<typeof parseRawEventTimes>) =>
      parseRawEventTimes(...args).lastFeedbackAtUnix;
    expect(feedback(pr(), [thread], [], [], [])).toBe(at("2026-02-05T00:00:00Z"));
    expect(feedback(pr(), [], [], [review as never], [])).toBe(at("2026-02-06T00:00:00Z"));
  });

  it("counts an approval only when it left inline comments", () => {
    const approval = (id: string) =>
      ({ id, createdAt: "2026-02-01T00:00:00Z", submittedAt: "2026-02-09T00:00:00Z" }) as never;
    const thread = {
      comments: {
        nodes: [{ body: "", createdAt: "2026-02-02T00:00:00Z", pullRequestReview: { id: "A2" } }],
      },
    } as unknown as RawThread;
    const feedback = (approved: never[]) =>
      parseRawEventTimes(pr(), [thread], [], [], approved).lastFeedbackAtUnix;
    expect(feedback([approval("A1")])).toBe(at("2026-02-02T00:00:00Z"));
    expect(feedback([approval("A2")])).toBe(at("2026-02-09T00:00:00Z"));
  });

  it("ignores Shepherd's own marked replies and comments", () => {
    const own = { body: "<!-- pr-shepherd -->\nFixed.", createdAt: "2026-02-08T00:00:00Z" };
    const human = { body: "Looks off.", createdAt: "2026-02-01T00:00:00Z" };
    const thread = { comments: { nodes: [human, own] } } as unknown as RawThread;
    // GitHub wraps a thread reply in an empty review, which must not count either.
    const wrapper = { body: "", createdAt: "2026-02-08T00:00:00Z" } as never;
    const result = parseRawEventTimes(pr(), [thread], [own as RawComment], [wrapper], []);
    expect(result.lastFeedbackAtUnix).toBe(at("2026-02-01T00:00:00Z"));
  });

  it("distinguishes no ready-for-review event from an unread one", () => {
    expect(parseRawEventTimes(pr(), [], [], [], []).readyForReviewAtUnix).toBeNull();
    const event = pr({ readyForReviewEvents: { nodes: [{ createdAt: "2026-03-01T00:00:00Z" }] } });
    expect(parseRawEventTimes(event, [], [], [], []).readyForReviewAtUnix).toBe(
      at("2026-03-01T00:00:00Z"),
    );
    expect(
      parseRawEventTimes(pr({ readyForReviewEvents: undefined }), [], [], [], []),
    ).not.toHaveProperty("readyForReviewAtUnix");
  });
});
