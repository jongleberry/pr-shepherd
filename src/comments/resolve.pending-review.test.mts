import { describe, expect, it, vi } from "vitest";
import { repo, serve, wire } from "../../test-helpers/github/rest-read.test-support.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import { applyResolveOptions } from "./resolve.mts";

// Issue 943: a reply that names no review joins this login's pending review, where only the
// login can see it. Shepherd stops and hands such a PR to the user instead of shepherding it.
const message = "Fixed in the current head";
const refusal =
  '{"message":"Validation Failed","errors":[{"message":"user_id can only have one pending review per pull request"}]}';

const bulkApplies = () =>
  wire.requests.filter(({ body }) => String(body.query ?? "").includes("mutation BulkApply"));

/** A GraphQL GitHub whose replies come back in `states`, one per reply. */
async function graphqlGithub(states: string[]) {
  await serve((request, response) => {
    if (request.path === "/user") return response.end('{"login":"agent"}');
    const data = Object.fromEntries(
      states.map((state, i) => [`p${i}`, { comment: { id: `PRRC_p${i}`, state } }]),
    );
    if (String(request.body.query ?? "").includes("mutation BulkApply"))
      return response.end(
        JSON.stringify({ data: { ...data, r0: { thread: { isResolved: true } } } }),
      );
    return response.end('{"data":{}}');
  });
}

const apply = (
  transport: "graphql" | "rest",
  replyThreadIds: string[],
  options: {
    resolve?: string[];
    dismiss?: string[];
    minimize?: string[];
    pendingReviews?: number;
  } = {},
) =>
  runWithGithubTransport(transport, () =>
    applyResolveOptions(
      101,
      repo,
      {
        replyThreadIds,
        resolveThreadIds: options.resolve,
        dismissReviewIds: options.dismiss,
        minimizeCommentIds: options.minimize,
        dismissMessage: message,
      },
      ...(options.pendingReviews === undefined
        ? []
        : [{ pendingReviews: options.pendingReviews, evidence: new Map() }]),
    ),
  );

const handsOff = (instructions: string[] | undefined) =>
  instructions?.[0] === "Stop shepherding this PR: do not rerun Shepherd or this command.";

describe("a PR where this login holds a pending review", () => {
  it("sends nothing when the preflight counted one, and lists every operation as pending", async () => {
    await graphqlGithub(["SUBMITTED"]);
    const result = await apply("graphql", ["PRRT_11"], {
      resolve: ["PRRT_11"],
      dismiss: ["PRR_old"],
      minimize: ["IC_old"],
      pendingReviews: 1,
    });
    expect(bulkApplies()).toHaveLength(0);
    expect(result.repliedThreads).toEqual([]);
    expect(result.unrepliedThreads).toEqual(["PRRT_11"]);
    expect(result.unresolvedThreads).toEqual(["PRRT_11"]);
    expect(result.undismissedReviews).toEqual(["PRR_old"]);
    expect(result.unminimizedComments).toEqual(["IC_old"]);
    expect(result.errors.some((error) => error.startsWith("Nothing was sent"))).toBe(true);
    expect(result.pendingReview).toBe(true);
    expect(handsOff(result.instructions)).toBe(true);
  });

  it("reports a reply GitHub added to the pending review and stops", async () => {
    await graphqlGithub(["SUBMITTED", "PENDING"]);
    const result = await apply("graphql", ["PRRT_11", "PRRT_12"]);
    expect(result.repliedThreads).toEqual(["PRRT_11", "PRRT_12"]);
    expect(result.errors).toEqual([
      "GitHub added the replies to PRRT_12 to this login's pending review on this PR, where only this login can see them.",
    ]);
    expect(handsOff(result.instructions)).toBe(true);
    expect(result.instructions?.at(-1)).toContain("replies to PRRT_12 are in that review");
  });

  it("sends no later chunk after a reply joins the pending review", async () => {
    const ids = Array.from({ length: 11 }, (_, i) => `PRRT_${i}`);
    await graphqlGithub(["PENDING", ...Array(9).fill("SUBMITTED")]);
    const result = await apply("graphql", ids);
    expect(bulkApplies()).toHaveLength(1);
    expect(result.repliedThreads).toEqual(ids.slice(0, 10));
    expect(result.unrepliedThreads).toEqual(["PRRT_10"]);
    expect(result.pendingReview).toBe(true);
  });

  it("asks the user to keep a reply whose thread the same request resolved", async () => {
    await graphqlGithub(["PENDING"]);
    const result = await apply("graphql", ["PRRT_11"], { resolve: ["PRRT_11"] });
    expect(result.resolvedThreads).toEqual(["PRRT_11"]);
    expect(result.instructions?.at(-1)).toContain("also resolved PRRT_11");
    expect(result.instructions?.at(-1)).toContain("post those replies themselves");
  });

  it("changes nothing when the preflight counted none and every reply was submitted", async () => {
    await graphqlGithub(["SUBMITTED"]);
    const result = await apply("graphql", ["PRRT_11"], { pendingReviews: 0 });
    expect(result).toMatchObject({ repliedThreads: ["PRRT_11"], errors: [] });
    expect(result.instructions).toBeUndefined();
    expect(bulkApplies()).toHaveLength(1);
  });

  it("on REST, stops at a refused reply before resolving its thread", async () => {
    vi.stubEnv("CLAUDE_CODE_REMOTE", "true");
    await serve((request, response) => {
      if (request.path === "/user") return response.end('{"login":"agent"}');
      if (request.path.endsWith("/replies")) {
        response.statusCode = 422;
        return response.end(refusal);
      }
      if (request.method === "POST") return response.end('{"resolved":true}');
      return response.end("[]");
    });
    const result = await apply("rest", ["rest-thread-11"], { resolve: ["rest-thread-11"] });
    expect(result.unrepliedThreads).toEqual(["rest-thread-11"]);
    expect(result.unresolvedThreads).toEqual(["rest-thread-11"]);
    expect(wire.requests.some(({ path }) => path.endsWith("/resolve"))).toBe(false);
    expect(
      result.errors.some((error) =>
        error.startsWith("GitHub refused the replies to rest-thread-11"),
      ),
    ).toBe(true);
    expect(handsOff(result.instructions)).toBe(true);
  });
});
