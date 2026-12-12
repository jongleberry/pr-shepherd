import { describe, expect, it } from "vitest";
import { serve, repo } from "../../test-helpers/github/rest-read.test-support.mts";
import { readReplyRecoveryEvidence } from "./reply-recovery-read.mts";
import { runWithGithubTransport } from "./transport.mts";

// Issue 967: a reply can stay `PENDING` after its review was submitted, or with no review at all.
// Only a comment in a review that is itself pending sits in this login's draft.
const comment = (id: string, databaseId: number, state: string, review: string | null) => ({
  id,
  databaseId,
  body: `body ${id}`,
  state,
  pullRequestReview: review === null ? null : { state: review },
  author: { login: "agent" },
});

describe("reply recovery evidence for a pending comment", () => {
  it("marks a pending review's comment as pending, and any other pending comment as stranded", async () => {
    const nodes = [
      comment("root", 11, "SUBMITTED", "COMMENTED"),
      comment("draft", 12, "PENDING", "PENDING"),
      comment("submitted", 13, "PENDING", "COMMENTED"),
      comment("orphan", 14, "PENDING", null),
    ];
    await serve((_request, response) =>
      response.end(
        JSON.stringify({
          data: {
            viewer: { login: "agent" },
            nodes: [
              {
                id: "PRRT_one",
                pullRequest: { number: 101, repository: { nameWithOwner: "octocat/hello-world" } },
                comments: {
                  totalCount: nodes.length,
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes,
                },
              },
            ],
          },
        }),
      ),
    );

    const evidence = await runWithGithubTransport("graphql", () =>
      readReplyRecoveryEvidence(repo, 101, ["PRRT_one"]),
    );

    expect(evidence.get("PRRT_one")?.comments).toEqual([
      { id: "root", body: "body root", author: "agent" },
      { id: "draft", body: "body draft", author: "agent", pending: true },
      { id: "submitted", body: "body submitted", author: "agent", stranded: true },
      { id: "orphan", body: "body orphan", author: "agent", stranded: true },
    ]);
  });
});
