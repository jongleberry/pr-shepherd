import { describe, expect, it } from "vitest";
import { prefix, serve, wire } from "../../test-helpers/github/rest-read.test-support.mts";
import type { BatchPrData } from "../types.mts";
import { headChangeSinceRequest } from "./merge-request-head.mts";

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const MID = "c".repeat(40);
const REQUESTED = at("2026-01-10T00:00:00Z");

const move = (before: string, after: string, timestamp: string, activity_type = "push") => ({
  activity_type,
  before,
  after,
  timestamp,
});

async function change(
  over: Partial<BatchPrData>,
  activity: unknown[] | null = null,
  nextPage = false,
) {
  await serve((_request, response) => {
    if (nextPage) {
      const query = `ref=${encodeURIComponent("refs/heads/user-model")}&per_page=100&page=2`;
      const next = `https://api.github.com${prefix}/activity?${query}`;
      response.setHeader("link", `<${next}>; rel="next"`);
    }
    if (activity === null) response.statusCode = 404;
    response.end(JSON.stringify(activity ?? { message: "Not Found" }));
  });
  return headChangeSinceRequest({
    headRepoWithOwner: "octocat/hello-world",
    headRefName: "user-model",
    headRefOid: HEAD,
    autoMergeRequest: { mergeMethod: "SQUASH" },
    mergeRequestedAtUnix: REQUESTED,
    ...over,
  } as BatchPrData);
}

describe("headChangeSinceRequest — branch activity", () => {
  it("names the head at the request, not an intermediate push", async () => {
    expect(
      await change({}, [
        move(MID, HEAD, "2026-01-12T00:00:00Z", "force_push"),
        move(OLD, MID, "2026-01-11T00:00:00Z"),
        move("d".repeat(40), OLD, "2026-01-09T00:00:00Z"),
      ]),
    ).toEqual({
      headChangedSinceRequest: {
        requestedAtUnix: REQUESTED,
        currentHead: HEAD,
        pushedAtUnix: at("2026-01-12T00:00:00Z"),
        headAtRequest: OLD,
      },
    });
  });

  it.each(["pr_merge", "merge_queue_merge"])("counts a %s into the head branch", async (type) => {
    const merged = move(OLD, HEAD, "2026-01-11T00:00:00Z", type);
    expect((await change({}, [merged])).headChangedSinceRequest).toMatchObject({
      pushedAtUnix: at("2026-01-11T00:00:00Z"),
      headAtRequest: OLD,
    });
    const thenPush = [
      move(MID, HEAD, "2026-01-12T00:00:00Z"),
      move(OLD, MID, "2026-01-11T00:00:00Z", type),
    ];
    expect((await change({}, thenPush)).headChangedSinceRequest?.headAtRequest).toBe(OLD);
  });

  it("covers a queue entry without an auto-merge request", async () => {
    const result = await change({ autoMergeRequest: null, isInMergeQueue: true }, [
      move(OLD, HEAD, "2026-01-12T00:00:00Z"),
    ]);
    expect(result.headChangedSinceRequest?.headAtRequest).toBe(OLD);
  });

  it("reports nothing when the head was pushed before the request, even with a later check", async () => {
    expect(
      await change({ headPushedAtUnix: REQUESTED + 60 }, [move(OLD, HEAD, "2026-01-09T00:00:00Z")]),
    ).toEqual({});
  });

  it("reports nothing when the requested head was pushed back", async () => {
    expect(
      await change({}, [
        move(OLD, HEAD, "2026-01-12T00:00:00Z", "force_push"),
        move(HEAD, OLD, "2026-01-11T00:00:00Z"),
      ]),
    ).toEqual({});
  });

  it.each([
    ["does not name an intermediate head", OLD],
    ["still reports a head that returned to itself", HEAD],
  ])("%s when the page ends after the request", async (_name, before) => {
    const result = await change({}, [move(before, HEAD, "2026-01-12T00:00:00Z")], true);
    expect(result.headChangedSinceRequest).toEqual({
      requestedAtUnix: REQUESTED,
      currentHead: HEAD,
      pushedAtUnix: at("2026-01-12T00:00:00Z"),
    });
  });

  it("does not name an all-zero object id as the earlier head", async () => {
    const result = await change({}, [
      move("0".repeat(40), HEAD, "2026-01-12T00:00:00Z", "branch_creation"),
    ]);
    expect(result.headChangedSinceRequest).toEqual({
      requestedAtUnix: REQUESTED,
      currentHead: HEAD,
      pushedAtUnix: at("2026-01-12T00:00:00Z"),
    });
  });
});

describe("headChangeSinceRequest — unreadable activity", () => {
  it("dates the push from a force-push", async () => {
    expect(await change({ headForcePushedAtUnix: REQUESTED + 60 })).toEqual({
      headChangedSinceRequest: {
        requestedAtUnix: REQUESTED,
        currentHead: HEAD,
        pushedAtUnix: REQUESTED + 60,
      },
    });
  });

  it("reports nothing when the head was checked before the request", async () => {
    expect(await change({ headPushedAtUnix: REQUESTED - 60 })).toEqual({});
  });

  it("is unknown when the head's first check is later: a label can start one without a push", async () => {
    expect(await change({ headPushedAtUnix: REQUESTED + 60 })).toEqual({ headChangeUnknown: true });
  });

  it("is unknown without a check, even after an old force-push", async () => {
    expect(await change({ headForcePushedAtUnix: REQUESTED - 60 })).toEqual({
      headChangeUnknown: true,
    });
  });
});

describe("headChangeSinceRequest — no comparison", () => {
  it("is unknown, without a read, when the request time is missing", async () => {
    expect(await change({ mergeRequestedAtUnix: undefined }, [])).toEqual({
      headChangeUnknown: true,
    });
    expect(wire.requests).toHaveLength(0);
  });

  it("reads nothing without an active request", async () => {
    expect(await change({ autoMergeRequest: null }, [])).toEqual({});
    expect(wire.requests).toHaveLength(0);
  });
});
