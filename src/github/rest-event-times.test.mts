import { describe, expect, it } from "vitest";
import { serve, repo, prefix } from "../../test-helpers/github/rest-read.test-support.mts";
import { readRestTimeline, restEventTimes } from "./rest-event-times.mts";
import type { RestComment, RestReview } from "./rest-feedback-read.mts";
import type { RestSuite } from "./rest-suite-types.mts";
import { addPrShepherdMarker } from "../comments/marker.mts";

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const suite = (created_at: string) => ({ created_at }) as RestSuite;
const comment = (over: Partial<RestComment>) =>
  ({ id: 1, body: "x", created_at: "2026-02-01T00:00:00Z", ...over }) as RestComment;
const review = (over: Partial<RestReview>) =>
  ({
    id: 10,
    body: "",
    state: "COMMENTED",
    submitted_at: "2026-03-01T00:00:00Z",
    ...over,
  }) as RestReview;
const times = (over: Partial<Parameters<typeof restEventTimes>[0]> = {}) =>
  restEventTimes({
    prCreatedAt: undefined,
    suites: [suite("2026-01-01T00:00:00Z"), suite("2026-01-02T00:00:00Z")],
    timeline: [],
    issueComments: [],
    inlineComments: [],
    reviews: [],
    ...over,
  });
const marked = addPrShepherdMarker("reply");

describe("restEventTimes", () => {
  it("dates the push by the newest suite, raised by a later force-push", () => {
    expect(times().lastPushAtUnix).toBe(at("2026-01-02T00:00:00Z"));
    const forced = times({
      timeline: [{ event: "head_ref_force_pushed", created_at: "2026-01-03T00:00:00Z" }],
    });
    expect(forced.lastPushAtUnix).toBe(at("2026-01-03T00:00:00Z"));
  });

  it("raises the push to the PR's opening when its head was tested before the PR", () => {
    expect(times({ prCreatedAt: "2026-01-04T00:00:00Z" }).lastPushAtUnix).toBe(
      at("2026-01-04T00:00:00Z"),
    );
    expect(times({ prCreatedAt: "2025-12-01T00:00:00Z" }).lastPushAtUnix).toBe(
      at("2026-01-02T00:00:00Z"),
    );
  });

  it("leaves the push unknown without a suite or without the full timeline", () => {
    expect(times({ suites: [] })).not.toHaveProperty("lastPushAtUnix");
    const unread = times({ timeline: undefined });
    expect(unread).not.toHaveProperty("lastPushAtUnix");
    expect(unread).not.toHaveProperty("readyForReviewAtUnix");
  });

  it("takes the newest ready_for_review, null when there is none", () => {
    expect(times().readyForReviewAtUnix).toBeNull();
    const ready = times({
      timeline: [
        { event: "ready_for_review", created_at: "2026-01-05T00:00:00Z" },
        { event: "commented", created_at: "2026-01-09T00:00:00Z" },
        { event: "ready_for_review", created_at: "2026-01-06T00:00:00Z" },
      ],
    });
    expect(ready.readyForReviewAtUnix).toBe(at("2026-01-06T00:00:00Z"));
  });

  it("counts conversation and inline comments, skipping Shepherd's marker", () => {
    const mine = comment({ body: marked, created_at: "2026-04-01T00:00:00Z" });
    expect(times({ issueComments: [comment({}), mine] }).lastFeedbackAtUnix).toBe(
      at("2026-02-01T00:00:00Z"),
    );
    expect(times({ inlineComments: [mine] })).not.toHaveProperty("lastFeedbackAtUnix");
    expect(times()).not.toHaveProperty("lastFeedbackAtUnix");
  });

  it("counts a comment REST returns with a null body", () => {
    const empty = comment({ body: null as unknown as string, created_at: "2026-02-03T00:00:00Z" });
    expect(times({ issueComments: [empty] }).lastFeedbackAtUnix).toBe(at("2026-02-03T00:00:00Z"));
    expect(times({ inlineComments: [empty] }).lastFeedbackAtUnix).toBe(at("2026-02-03T00:00:00Z"));
  });

  it("dates a review and its inline comments by submission, not creation", () => {
    const inline = comment({
      id: 2,
      pull_request_review_id: 10,
      created_at: "2026-02-01T00:00:00Z",
    });
    expect(
      times({
        inlineComments: [inline],
        reviews: [review({ id: 10, submitted_at: "2026-02-09T00:00:00Z" })],
      }).lastFeedbackAtUnix,
    ).toBe(at("2026-02-09T00:00:00Z"));
    expect(times({ reviews: [review({ body: "Nit." })] }).lastFeedbackAtUnix).toBe(
      at("2026-03-01T00:00:00Z"),
    );
  });

  it("skips an empty review, a marked review, a pending review and a bare approval", () => {
    const reviews = [
      review({ id: 1 }),
      review({ id: 2, body: marked }),
      review({ id: 3, body: "draft", submitted_at: undefined, state: "PENDING" }),
      review({ id: 4, state: "APPROVED", body: "LGTM" }),
    ];
    expect(times({ reviews })).not.toHaveProperty("lastFeedbackAtUnix");
  });

  it("counts an approval that left inline comments", () => {
    const inline = comment({ id: 2, pull_request_review_id: 4, body: marked });
    const approved = review({ id: 4, state: "APPROVED", submitted_at: "2026-03-05T00:00:00Z" });
    expect(times({ inlineComments: [inline], reviews: [approved] }).lastFeedbackAtUnix).toBe(
      at("2026-03-05T00:00:00Z"),
    );
  });
});

describe("readRestTimeline", () => {
  const event = { event: "ready_for_review", created_at: "2026-01-05T00:00:00Z" };
  const path = `${prefix}/issues/101/timeline`;

  it("returns the events of a timeline that fits in the page limit", async () => {
    await serve((_request, response) => response.end(JSON.stringify([event])));
    expect(await readRestTimeline(101, repo)).toEqual([event]);
  });

  it("leaves a timeline longer than its page limit unread", async () => {
    await serve((request, response) => {
      const url = new URL(request.path, "https://api.github.com");
      const page = Number(url.searchParams.get("page") ?? 1);
      const next = `<https://api.github.com${path}?per_page=100&page=${page + 1}>; rel="next"`;
      response.setHeader("link", next);
      response.end(JSON.stringify([event]));
    });
    expect(await readRestTimeline(101, repo)).toBeUndefined();
  });

  it("treats a missing route as unknown", async () => {
    await serve((_request, response) => {
      response.statusCode = 404;
      response.end('{"message":"Not Found"}');
    });
    expect(await readRestTimeline(101, repo)).toBeUndefined();
  });

  it("propagates any other error", async () => {
    await serve((_request, response) => {
      response.statusCode = 422;
      response.end('{"message":"Unprocessable"}');
    });
    await expect(readRestTimeline(101, repo)).rejects.toThrow();
  });
});
