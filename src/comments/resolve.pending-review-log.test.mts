import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prefix, repo, serve } from "../../test-helpers/github/rest-read.test-support.mts";
import { apply, graphqlHarness } from "../../test-helpers/comments/pending-review.test-support.mts";
import { _resetLogState, initLog } from "../log/log-file.mts";

const draft = "A private draft comment only its author may read";

async function debugLog(): Promise<() => string> {
  vi.stubEnv("PR_SHEPHERD_LOG_DISABLED", "");
  vi.stubEnv("CI", "");
  _resetLogState();
  const path = await initLog({ owner: repo.owner, repo: repo.name });
  if (!path) throw new Error("the debug log did not start");
  return () => readFileSync(path, "utf8");
}

afterEach(() => _resetLogState());

describe("pending-review text in the debug log", () => {
  it("leaves a draft's text out of the log on GraphQL while logging the reply", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [{ id: "PRR_draft", bodies: [draft] }],
    });
    const log = await debugLog();
    await apply("graphql");
    expect(log()).toContain("PRRC_p0");
    expect(log()).toContain("private body not logged");
    expect(log()).not.toContain(draft);
  });

  it("leaves a draft's text out of the log on REST", async () => {
    vi.stubEnv("CLAUDE_CODE_REMOTE", "true");
    await serve((request, response) => {
      if (request.path === "/user") return response.end('{"login":"agent"}');
      if (request.path.endsWith("/replies")) {
        response.statusCode = 422;
        return response.end(
          '{"message":"Validation Failed","errors":[{"message":"user_id can only have one pending review per pull request"}]}',
        );
      }
      if (request.path.startsWith(`${prefix}/pulls/101/reviews/77/comments`))
        return response.end(JSON.stringify([{ body: draft }]));
      if (request.path.startsWith(`${prefix}/pulls/101/reviews`))
        return response.end(JSON.stringify([{ id: 77, state: "PENDING", body: draft }]));
      return response.end("[]");
    });
    const log = await debugLog();
    await apply("rest", "rest-thread-11");
    expect(log()).toContain("can only have one pending review");
    expect(log()).not.toContain(draft);
  });
});
