import { describe, expect, it } from "vitest";
import { repo } from "../../test-helpers/github/rest-read.test-support.mts";
import {
  apply,
  graphqlHarness,
  message,
  submits,
} from "../../test-helpers/comments/pending-review.test-support.mts";
import { runWithGithubTransport } from "../github/transport.mts";
import { applyResolveOptions } from "./resolve.mts";

describe("whose pending review a reply joined", () => {
  it("leaves a person's empty draft that only this run's reply joined, with no preflight count", async () => {
    await graphqlHarness({
      replyState: "PENDING",
      pending: [{ id: "PRR_empty", bodies: [], joined: true }],
    });
    const result = await apply("graphql");
    expect(submits()).toHaveLength(0);
    expect(result.publishedPendingReviews).toBeUndefined();
    expect(result.errors.some((error) => error.includes("PRR_empty"))).toBe(true);
    expect(result.instructions?.some((step) => step.includes("--reply-thread-ids PRRT_11 "))).toBe(
      true,
    );
  });

  it("names only the reply GitHub reported as pending when a draft is discarded", async () => {
    await graphqlHarness({
      replyState: ["SUBMITTED", "PENDING"],
      pending: [{ id: "PRR_draft", bodies: ["A reviewer's own draft comment"] }],
    });
    const result = await runWithGithubTransport("graphql", () =>
      applyResolveOptions(101, repo, {
        replyThreadIds: ["PRRT_11", "PRRT_12"],
        dismissMessage: message,
      }),
    );
    expect(result.repliedThreads).toEqual(["PRRT_11", "PRRT_12"]);
    const discard = result.instructions?.find((step) => step.includes("discards it instead"));
    expect(discard).toContain("--reply-thread-ids PRRT_12 ");
    expect(discard).not.toContain("PRRT_11");
  });
});
