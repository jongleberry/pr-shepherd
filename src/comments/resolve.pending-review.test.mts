import { describe, expect, it, vi } from "vitest";
import { wire, serve, prefix } from "../../test-helpers/github/rest-read.test-support.mts";
import {
  apply,
  graphqlHarness,
  message,
  ours,
  pendingReads,
  submits,
} from "../../test-helpers/comments/pending-review.test-support.mts";
import { addPrShepherdMarker } from "./marker.mts";

describe("replies that join a pending review", () => {
  it("publishes a pending review that holds only pr-shepherd replies", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [{ id: "PRR_ours", bodies: [ours, addPrShepherdMarker(message)] }],
    });
    const result = await apply("graphql");
    expect(result.repliedThreads).toEqual(["PRRT_11"]);
    expect(result.publishedPendingReviews).toEqual(["PRR_ours"]);
    expect(result.errors).toEqual([]);
    expect(submits().map(({ body }) => body.variables)).toEqual([{ id: "PRR_ours" }]);
  });

  it("leaves a person's draft unsubmitted and reports it without resending the reply", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [
        {
          id: "PRR_draft",
          bodies: ["A reviewer's own draft comment"],
          joined: [0],
          drafted: true,
        },
        { id: "PRR_empty", bodies: [] },
      ],
    });
    const result = await apply("graphql");
    expect(result.repliedThreads).toEqual(["PRRT_11"]);
    expect(result.unrepliedThreads).toBeUndefined();
    expect(result.publishedPendingReviews).toBeUndefined();
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("PRR_draft, PRR_empty");
    expect(result.instructions?.[0]).toContain("PRR_draft, PRR_empty");
    expect(result.instructions?.[1]).toContain("--reply-thread-ids PRRT_11 ");
    expect(submits()).toHaveLength(0);
  });

  it("reads no pending reviews when GitHub reports the reply as submitted", async () => {
    await graphqlHarness({ replyState: "SUBMITTED", pending: [] });
    const result = await apply("graphql");
    expect(result.repliedThreads).toEqual(["PRRT_11"]);
    expect(pendingReads()).toHaveLength(0);
  });

  it("accepts a submit that fails because another process already published the review", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [{ id: "PRR_ours", bodies: [ours] }],
      submit: () => '{"data":null,"errors":[{"message":"Can not submit a non-pending review"}]}',
      pendingAfterSubmit: [],
    });
    const result = await apply("graphql");
    expect(result.publishedPendingReviews).toEqual(["PRR_ours"]);
    expect(result.errors).toEqual([]);
  });

  it("reports a review that stays pending after a failed submit", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [{ id: "PRR_ours", bodies: [ours] }],
      submit: () => '{"data":null,"errors":[{"message":"Something went wrong"}]}',
      pendingAfterSubmit: [{ id: "PRR_ours", bodies: [ours] }],
    });
    const result = await apply("graphql");
    expect(result.repliedThreads).toEqual(["PRRT_11"]);
    expect(result.publishedPendingReviews).toBeUndefined();
    expect(result.errors.some((error) => error.includes("PRR_ours"))).toBe(true);
    expect(result.instructions?.some((step) => step.includes("Do not resend"))).toBe(true);
  });

  it("publishes pr-shepherd's pending review when REST refuses a reply because of it", async () => {
    vi.stubEnv("CLAUDE_CODE_REMOTE", "true");
    await serve((request, response) => {
      if (request.path === "/user") return response.end('{"login":"agent"}');
      if (request.path.endsWith("/replies")) {
        response.statusCode = 422;
        return response.end(
          '{"message":"Validation Failed","errors":[{"resource":"PullRequestReview","field":"user_id","message":"user_id can only have one pending review per pull request"}]}',
        );
      }
      if (request.method === "POST") return response.end('{"state":"COMMENTED"}');
      if (request.path.startsWith(`${prefix}/pulls/101/reviews/77/comments`))
        return response.end(JSON.stringify([{ body: ours }]));
      if (request.path.startsWith(`${prefix}/pulls/101/reviews`))
        return response.end(
          JSON.stringify([
            { id: 76, state: "COMMENTED" },
            { id: 77, state: "PENDING" },
          ]),
        );
      return response.end("[]");
    });
    const result = await apply("rest", "rest-thread-11");
    expect(result.repliedThreads).toEqual([]);
    expect(result.publishedPendingReviews).toEqual(["77"]);
    expect(result.instructions?.at(-1)).toContain("--reply-thread-ids rest-thread-11");
    expect(
      wire.requests.filter(({ method, path }) => method === "POST" && path.includes("/reviews/")),
    ).toMatchObject([
      { path: `${prefix}/pulls/101/reviews/77/events`, body: { event: "COMMENT" } },
    ]);
  });

  it("reads no pending reviews after a REST reply that GitHub accepted", async () => {
    vi.stubEnv("CLAUDE_CODE_REMOTE", "true");
    await serve((request, response) => {
      if (request.path === "/user") return response.end('{"login":"agent"}');
      if (request.method === "POST") return response.end('{"id":14}');
      return response.end("[]");
    });
    const result = await apply("rest", "rest-thread-11");
    expect(result.repliedThreads).toEqual(["rest-thread-11"]);
    expect(wire.requests.filter(({ path }) => path.includes("/reviews"))).toHaveLength(0);
  });
});
