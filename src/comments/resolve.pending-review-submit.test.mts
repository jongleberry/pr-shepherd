import { describe, expect, it, vi } from "vitest";
import { prefix, repo, serve } from "../../test-helpers/github/rest-read.test-support.mts";
import {
  apply,
  graphqlHarness,
  message,
  ours,
  submits,
} from "../../test-helpers/comments/pending-review.test-support.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import { applyResolveOptions } from "./resolve.mts";

const refused = '{"data":null,"errors":[{"message":"Could not submit the review"}]}';
const accepted = '{"data":{"submitPullRequestReview":{"pullRequestReview":{"state":"COMMENTED"}}}}';

describe("a pending review whose submit fails", () => {
  it("reports a review the author discarded as deleted, not published, and names the reply to resend", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [{ id: "PRR_ours", bodies: [ours], joined: [0] }],
      submit: () => refused,
      discarded: ["PRR_ours"],
    });
    const result = await apply("graphql");
    expect(result.publishedPendingReviews).toBeUndefined();
    expect(result.errors.some((error) => error.includes("PRR_ours was discarded"))).toBe(true);
    expect(result.instructions?.some((step) => step.includes("--reply-thread-ids PRRT_11 "))).toBe(
      true,
    );
    // A confirmed discard is not an unread review: no step says to leave that reply alone.
    expect(result.instructions?.some((step) => step.includes("Do not resend the replied"))).toBe(
      false,
    );
  });

  it("names only the replies of the discarded review when another was published", async () => {
    let calls = 0;
    await graphqlHarness({
      replyState: ["PENDING", "PENDING"],
      pending: [
        { id: "PRR_first", bodies: [ours], joined: [0] },
        { id: "PRR_second", bodies: [ours], joined: [1] },
      ],
      submit: () => (++calls === 1 ? accepted : refused),
      discarded: ["PRR_second"],
    });
    const result = await runWithGithubTransport("graphql", () =>
      applyResolveOptions(101, repo, {
        replyThreadIds: ["PRRT_11", "PRRT_12"],
        dismissMessage: message,
      }),
    );
    expect(result.publishedPendingReviews).toEqual(["PRR_first"]);
    const resend = result.instructions?.find((step) => step.includes("--reply-thread-ids"));
    expect(resend).toContain("--reply-thread-ids PRRT_12 ");
    expect(resend).not.toContain("PRRT_11");
  });

  it("keeps a rate limit met by the state check after a failed submit", async () => {
    let calls = 0;
    await graphqlHarness({
      replyState: "PENDING",
      pending: [
        { id: "PRR_first", bodies: [ours] },
        { id: "PRR_second", bodies: [ours] },
      ],
      submit: () => (++calls === 1 ? accepted : refused),
      states:
        '{"data":null,"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded"}]}',
    });
    const result = await apply("graphql");
    expect(result.rateLimit).toBeDefined();
    expect(result.publishedPendingReviews).toEqual(["PRR_first"]);
  });

  it("sends nothing when the review it would publish before replying was discarded", async () => {
    await graphqlHarness({
      replyState: "SUBMITTED",
      pending: [{ id: "PRR_ours", bodies: [ours] }],
      submit: () => refused,
      discarded: ["PRR_ours"],
    });
    const result = await apply("graphql", "PRRT_11", 1);
    expect(result.repliedThreads).toEqual([]);
    expect(result.errors.some((error) => error.includes("PRR_ours was discarded"))).toBe(true);
  });

  it("on REST, counts a review another process submitted first as published", async () => {
    vi.stubEnv("CLAUDE_CODE_REMOTE", "true");
    let submitted = false;
    await serve((request, response) => {
      if (request.path === "/user") return response.end('{"login":"agent"}');
      if (request.path.endsWith("/replies")) {
        response.statusCode = 422;
        return response.end(
          '{"message":"Validation Failed","errors":[{"message":"user_id can only have one pending review per pull request"}]}',
        );
      }
      if (request.method === "POST") {
        submitted = true;
        response.statusCode = 422;
        return response.end('{"message":"Can not submit a non-pending review"}');
      }
      if (request.path.startsWith(`${prefix}/pulls/101/reviews/77/comments`))
        return response.end(JSON.stringify([{ body: ours }]));
      if (request.path.startsWith(`${prefix}/pulls/101/reviews`))
        return response.end(
          JSON.stringify([{ id: 77, state: submitted ? "COMMENTED" : "PENDING" }]),
        );
      return response.end("[]");
    });
    const result = await apply("rest", "rest-thread-11");
    expect(result.publishedPendingReviews).toEqual(["77"]);
  });

  it("keeps the reviews it already published when the state check fails", async () => {
    let calls = 0;
    await graphqlHarness({
      replyState: "PENDING",
      pending: [
        { id: "PRR_first", bodies: [ours] },
        { id: "PRR_second", bodies: [ours] },
      ],
      submit: () => (++calls === 1 ? accepted : refused),
      states:
        '{"data":{"viewer":{"login":"agent"},"nodes":[null]},"errors":[{"type":"INTERNAL","message":"Something went wrong"}]}',
    });
    const result = await apply("graphql");
    expect(submits()).toHaveLength(2);
    expect(result.publishedPendingReviews).toEqual(["PRR_first"]);
    expect(result.errors.some((error) => error.includes("PRR_second"))).toBe(true);
  });
});
