import { describe, expect, it } from "vitest";
import {
  serve,
  serveWithEtags,
  etagResponses,
  repo,
  pull,
} from "../../test-helpers/github/rest-read.test-support.mts";
import { makeRawPr, makeResponse } from "../../test-helpers/github/batch-fixtures.mts";
import { freshLoadConfig } from "../../test-helpers/config/load-test-support.mts";
import { runIterate } from "../commands/iterate/index.mts";
import { runWithGithubTransport } from "./transport.mts";

/**
 * In GraphQL mode the ready delay's head push time is a REST call site: one page of the head
 * repository's activity for the head branch, conditional so an unchanged answer is a 304.
 */
const HEAD = "a".repeat(40);
const ACTIVITY = "/repos/owner/repo/activity";

async function servePr() {
  serveWithEtags();
  await serve((request, response) => {
    const path = request.path.split("?")[0]!;
    if (path === "/graphql") {
      response.end(
        JSON.stringify(
          makeResponse(
            makeRawPr({
              number: 101,
              updatedAt: "2026-10-09T00:00:00Z",
              mergeable: "MERGEABLE",
              mergeStateStatus: "CLEAN",
              headRefOid: HEAD,
              reviewThreads: {
                pageInfo: { hasPreviousPage: false, startCursor: null },
                nodes: [],
              },
            }),
            "me",
          ),
        ),
      );
    } else if (path === ACTIVITY) {
      response.end(
        JSON.stringify([{ activity_type: "push", after: HEAD, timestamp: "2026-10-09T00:00:00Z" }]),
      );
    } else if (path === "/repos/octocat/hello-world/pulls/101") {
      response.end(JSON.stringify({ ...pull, mergeable: true, mergeable_state: "clean" }));
    } else if (path.includes("/actions/runs")) {
      response.end('{"total_count":0,"workflow_runs":[]}');
    } else response.end("[]");
  });
}

const tick = (readyDelaySeconds: number) =>
  runWithGithubTransport("graphql", () =>
    runIterate({
      prNumber: 101,
      targetRepository: repo,
      format: "json",
      readyDelaySeconds,
      stallTimeoutSeconds: 0,
      noAutoMarkReady: true,
      fingerprintCache: false,
    }),
  );

const activity = () => etagResponses.filter((entry) => entry.path.split("?")[0] === ACTIVITY);

describe("GraphQL ready-delay activity read", () => {
  it("reads no activity without a ready delay", async () => {
    await freshLoadConfig();
    await servePr();
    await tick(0);
    expect(activity()).toEqual([]);
  });

  it("charges one activity read on the cold tick and a 304 while it is unchanged", async () => {
    await freshLoadConfig();
    await servePr();
    await tick(600);
    expect(activity()).toEqual([expect.objectContaining({ status: 200 })]);
    expect(activity()[0]!.path).toContain("ref=refs%2Fheads%2Ffeature");
    etagResponses.length = 0;
    await tick(600);
    expect(activity()).toEqual([expect.objectContaining({ status: 304 })]);
  });
});
