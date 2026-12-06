import { describe, expect, it } from "vitest";
import { serve, wire } from "../../test-helpers/github/rest-read.test-support.mts";
import { applyActivityPushTime } from "./activity-push-time.mts";

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const HEAD = "a".repeat(40);
const entry = (activity_type: string, after: string, timestamp: string) => ({
  activity_type,
  after,
  timestamp,
});
const REF = "feat/x y#1";
const SUITE_AT = at("2026-01-15T00:00:00Z");

/** Applies the activity page the server answers to a head whose suites date its push at SUITE_AT. */
async function pushTime(entries: unknown[], over: { repo?: string | null } = {}) {
  await serve((_request, response) => response.end(JSON.stringify(entries)));
  const data: { lastPushAtUnix?: number; [key: string]: unknown } = {
    headRepoWithOwner: "repo" in over ? over.repo : "octocat/fork",
    headRefName: REF,
    headRefOid: HEAD,
    lastPushAtUnix: SUITE_AT,
  };
  await applyActivityPushTime(data as Parameters<typeof applyActivityPushTime>[0]);
  return data.lastPushAtUnix;
}

describe("applyActivityPushTime", () => {
  it("raises the push time to the newest tip move that landed the head", async () => {
    expect(
      await pushTime([
        entry("push", HEAD, "2026-02-01T00:00:00Z"),
        entry("push", "b", "2026-01-01T00:00:00Z"),
      ]),
    ).toBe(at("2026-02-01T00:00:00Z"));
  });

  it.each(["force_push", "branch_creation"])("counts %s", async (type) => {
    expect(await pushTime([entry(type, HEAD, "2026-02-01T00:00:00Z")])).toBe(
      at("2026-02-01T00:00:00Z"),
    );
  });

  it("does not lower a push time the suites or PR opening put later", async () => {
    expect(await pushTime([entry("push", HEAD, "2026-01-01T00:00:00Z")])).toBe(SUITE_AT);
  });

  it("is unknown when the newest tip move is another commit, even if an older one matches", async () => {
    expect(
      await pushTime([
        entry("push", "b", "2026-02-01T00:00:00Z"),
        entry("push", HEAD, "2026-01-01T00:00:00Z"),
      ]),
    ).toBeUndefined();
  });

  it("skips entries that do not move the tip", async () => {
    expect(
      await pushTime([
        entry("pr_merge", "c", "2026-03-01T00:00:00Z"),
        entry("push", HEAD, "2026-02-01T00:00:00Z"),
      ]),
    ).toBe(at("2026-02-01T00:00:00Z"));
  });

  it("is unknown with only merges or deletions, or an empty page", async () => {
    expect(
      await pushTime([
        entry("pr_merge", HEAD, "2026-03-01T00:00:00Z"),
        entry("branch_deletion", HEAD, "2026-03-02T00:00:00Z"),
      ]),
    ).toBeUndefined();
    expect(await pushTime([])).toBeUndefined();
  });

  it("is unknown for an unreadable timestamp", async () => {
    expect(await pushTime([entry("push", HEAD, "not a date")])).toBeUndefined();
  });

  it("reads one page of the head repository's branch activity, with the ref encoded", async () => {
    await pushTime([entry("push", HEAD, "2026-02-01T00:00:00Z")]);
    expect(wire.requests.map((request) => request.path)).toEqual([
      `/repos/octocat/fork/activity?ref=${encodeURIComponent(`refs/heads/${REF}`)}&per_page=100`,
    ]);
  });

  it("does not follow a further page", async () => {
    await serve((_request, response) => {
      const ref = encodeURIComponent(`refs/heads/${REF}`);
      response.setHeader(
        "link",
        `<https://api.github.com/repos/octocat/fork/activity?ref=${ref}&per_page=100&page=2>; rel="next"`,
      );
      response.end(JSON.stringify([entry("pr_merge", HEAD, "2026-02-01T00:00:00Z")]));
    });
    const data = {
      headRepoWithOwner: "octocat/fork",
      headRefName: REF,
      headRefOid: HEAD,
      lastPushAtUnix: SUITE_AT,
    };
    await applyActivityPushTime(data);
    expect(data).not.toHaveProperty("lastPushAtUnix");
    expect(wire.requests).toHaveLength(1);
  });

  it("is unknown without a head repository, and makes no request", async () => {
    expect(await pushTime([entry("push", HEAD, "2026-02-01T00:00:00Z")], { repo: null })).toBe(
      undefined,
    );
    expect(wire.requests).toEqual([]);
  });

  it("keeps an unknown push time unknown rather than inventing one", async () => {
    await serve((_request, response) =>
      response.end(JSON.stringify([entry("push", HEAD, "2026-02-01T00:00:00Z")])),
    );
    const data: Parameters<typeof applyActivityPushTime>[0] = {
      headRepoWithOwner: "octocat/fork",
      headRefName: REF,
      headRefOid: HEAD,
    };
    await applyActivityPushTime(data);
    expect(data).not.toHaveProperty("lastPushAtUnix");
  });

  // A failed optional read must not fail the tick or, in GraphQL mode, look like a GraphQL outage.
  it.each([404, 403, 422, 503])("is unknown when the read fails with %i", async (status) => {
    await serve((_request, response) => {
      response.statusCode = status;
      response.end('{"message":"Failed"}');
    });
    const data = {
      headRepoWithOwner: "octocat/fork",
      headRefName: REF,
      headRefOid: HEAD,
      lastPushAtUnix: SUITE_AT,
    };
    await applyActivityPushTime(data);
    expect(data).not.toHaveProperty("lastPushAtUnix");
  });

  it("rethrows a failure that is not a GitHub request error", async () => {
    // A lone surrogate cannot be URI-encoded: a local bug must surface, not read as unknown.
    await serve((_request, response) => response.end("[]"));
    await expect(
      applyActivityPushTime({
        headRepoWithOwner: "octocat/fork",
        headRefName: "\uD800",
        headRefOid: HEAD,
        lastPushAtUnix: SUITE_AT,
      }),
    ).rejects.toBeInstanceOf(URIError);
  });
});
