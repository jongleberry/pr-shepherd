import { describe, expect, it } from "vitest";
import {
  serve,
  repo,
  serveWithEtags,
  etagResponses as log,
} from "../../test-helpers/github/rest-read.test-support.mts";
import { restIterateRoutes } from "../../test-helpers/github/rest-iterate-routes.test-support.mts";
import { freshLoadConfig } from "../../test-helpers/config/load-test-support.mts";
import { runIterate } from "../commands/iterate/index.mts";
import { runWithGithubTransport } from "./transport.mts";

async function serveOnePr() {
  serveWithEtags();
  const routes = restIterateRoutes({ pending: true });
  await serve((request, response) => {
    const path = request.path.split("?")[0]!;
    if (path === "/repos/octocat/hello-world/branches/main") {
      response.end(
        JSON.stringify({
          name: "main",
          commit: { sha: "bbb222" },
          protected: false,
          protection: { enabled: false },
        }),
      );
    } else if (path === "/user") response.end('{"login":"me"}');
    else void routes(request, response);
  });
}

const tick = (readyDelaySeconds: number) =>
  runWithGithubTransport("rest", () =>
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

const charged = () => log.filter((entry) => entry.status !== 304);
const timeline = (entries: typeof log) => entries.filter((e) => e.path.includes("/timeline"));
const activity = (entries: typeof log) => entries.filter((e) => e.path.includes("/activity"));

describe("REST ready-delay event times tick cost", () => {
  it("reads no timeline without a ready delay", async () => {
    await freshLoadConfig();
    await serveOnePr();
    await tick(0);
    expect(timeline(log)).toEqual([]);
    expect(activity(log)).toEqual([]);
    expect(charged()).toHaveLength(13);
  });

  it("charges one timeline and one activity read on the cold tick, none while unchanged", async () => {
    await freshLoadConfig();
    await serveOnePr();
    await tick(600);
    // The 13 snapshot reads plus the issue timeline and the head branch's activity page.
    expect(charged()).toHaveLength(15);
    expect(timeline(charged())).toHaveLength(1);
    expect(activity(charged())).toHaveLength(1);
    expect(activity(charged())[0]!.path).toContain("ref=refs%2Fheads%2F");
    log.length = 0;
    await tick(600);
    expect(charged()).toEqual([]);
    expect(timeline(log)).toEqual([expect.objectContaining({ status: 304 })]);
    expect(activity(log)).toEqual([expect.objectContaining({ status: 304 })]);
  });
});
