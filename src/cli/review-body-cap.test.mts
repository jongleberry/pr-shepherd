import { describe, expect, it } from "vitest";
import { capReviewBody } from "./review-body-cap.mts";

describe("capReviewBody", () => {
  const longBody = Array.from({ length: 400 }, (_, i) => `finding ${i}: ${"x".repeat(40)}`).join(
    "\n",
  );

  it("returns a review within the cap unchanged", () => {
    const review = { id: "PRR_a", body: "short" };
    expect(capReviewBody(review, 10_000)).toBe(review);
  });

  it("leaves the body whole when the cap is 0", () => {
    const review = { id: "PRR_a", body: longBody };
    expect(capReviewBody(review, 0)).toBe(review);
  });

  it("names the review ID and gives a GraphQL command for an over-cap body", () => {
    const capped = capReviewBody({ id: "PRR_a", body: longBody }, 2_000);
    expect(capped.body.length).toBeLessThan(2_500);
    expect(capped.body).toContain("finding 0:");
    expect(capped.body).toContain("finding 399:");
    expect(capped.body).toMatch(
      /\[…\d+ chars elided — reviewId=PRR_a is over the 2000-char cap; read the full review with: gh api graphql -f query='query \{ node\(id: "PRR_a"\) \{ \.\.\. on PullRequestReview \{ body \} \} \}' --jq \.data\.node\.body\]/,
    );
  });

  it("gives a REST command when the review URL is known", () => {
    const capped = capReviewBody(
      { id: "PRR_a", body: longBody, url: "https://github.com/o/r/pull/7#pullrequestreview-123" },
      2_000,
    );
    expect(capped.body).toContain(
      "read the full review with: gh api repos/o/r/pulls/7/reviews/123 --jq .body]",
    );
  });

  it("caps a body whose only content is one long code block, closing the fence", () => {
    const body = [
      "```ts",
      ...Array.from({ length: 300 }, (_, i) => `const v${i} = ${i};`),
      "```",
    ].join("\n");
    const capped = capReviewBody({ id: "PRR_a", body }, 1_000);
    expect(capped.body.length).toBeLessThan(1_300);
    expect(capped.body).toMatch(
      /\n```\n\n\[…\d+ chars elided — reviewId=PRR_a is over the 1000-char cap;/,
    );
  });
});
