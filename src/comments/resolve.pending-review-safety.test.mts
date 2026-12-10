import { describe, expect, it, vi } from "vitest";
import { repo, serve, wire } from "../../test-helpers/github/rest-read.test-support.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import { applyResolveOptions } from "./resolve.mts";
import {
  apply,
  graphqlHarness,
  message,
  ours,
  submits,
} from "../../test-helpers/comments/pending-review.test-support.mts";

describe("pending reviews Shepherd must not publish", () => {
  it("leaves a review whose summary a person wrote, even when every comment is Shepherd's", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [{ id: "PRR_summary", bodies: [ours], summary: "Half-written review notes" }],
    });
    const result = await apply("graphql");
    expect(result.publishedPendingReviews).toBeUndefined();
    expect(result.errors.some((error) => error.includes("PRR_summary"))).toBe(true);
    expect(submits()).toHaveLength(0);
  });

  it("reads a second page of comments and leaves a review whose later comment a person wrote", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [{ id: "PRR_long", bodies: [ours], later: ["A reviewer's own draft comment"] }],
    });
    const result = await apply("graphql");
    expect(result.errors.some((error) => error.includes("PRR_long"))).toBe(true);
    expect(submits()).toHaveLength(0);
  });

  it("publishes nothing when GitHub returns an unreadable pending review", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [null, { id: "PRR_ours", bodies: [ours] }],
    });
    const result = await apply("graphql");
    expect(result.repliedThreads).toEqual(["PRRT_11"]);
    expect(result.publishedPendingReviews).toBeUndefined();
    expect(result.errors.some((error) => error.includes("unreadable"))).toBe(true);
    expect(submits()).toHaveLength(0);
  });

  it("names the refused reply for a resend when the proxy then refuses the pending-review read", async () => {
    vi.stubEnv("CLAUDE_CODE_REMOTE", "true");
    await serve((request, response) => {
      if (request.path === "/user") return response.end('{"login":"agent"}');
      if (request.path.endsWith("/replies")) {
        response.statusCode = 422;
        return response.end(
          '{"message":"Validation Failed","errors":[{"message":"user_id can only have one pending review per pull request"}]}',
        );
      }
      if (request.path.includes("/reviews")) {
        response.statusCode = 403;
        return response.end('{"message":"GitHub access is not enabled for this session"}');
      }
      return response.end("[]");
    });
    const result = await apply("rest", "rest-thread-11");
    expect(result.sessionRefusal).toBeDefined();
    expect(result.instructions?.at(-1)).toContain("--reply-thread-ids rest-thread-11");
  });

  it("sends nothing more and lists a refused reply once when the run then stops", async () => {
    vi.stubEnv("CLAUDE_CODE_REMOTE", "true");
    let replies = 0;
    await serve((request, response) => {
      if (request.path === "/user") return response.end('{"login":"agent"}');
      if (request.path.endsWith("/replies")) {
        replies += 1;
        response.statusCode = replies === 1 ? 422 : 403;
        return response.end(
          replies === 1
            ? '{"message":"Validation Failed","errors":[{"message":"user_id can only have one pending review per pull request"}]}'
            : '{"message":"GitHub access is not enabled for this session"}',
        );
      }
      return response.end("[]");
    });
    const result = await runWithGithubTransport("rest", () =>
      applyResolveOptions(101, repo, {
        replyThreadIds: ["rest-thread-11", "rest-thread-12"],
        dismissMessage: message,
      }),
    );
    expect(result.sessionRefusal).toBeDefined();
    expect(result.unrepliedThreads).toEqual(["rest-thread-11", "rest-thread-12"]);
    expect(result.instructions?.some((step) => step.includes("--reply-thread-ids"))).toBe(false);
    expect(wire.requests.some(({ path }) => path.includes("/reviews"))).toBe(false);
    expect(
      result.errors.some((error) => error.includes("before Shepherd could check or publish")),
    ).toBe(true);
  });

  it("stops submitting and reports the rate limit when a submit hits one", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [
        { id: "PRR_first", bodies: [ours] },
        { id: "PRR_second", bodies: [ours] },
      ],
      submit: () =>
        '{"data":null,"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded"}]}',
    });
    const result = await apply("graphql");
    expect(result.rateLimit).toBeDefined();
    expect(submits()).toHaveLength(1);
    expect(result.instructions?.some((step) => step.includes("Do not resend"))).toBe(true);
  });
});
