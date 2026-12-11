import { serve, comment } from "../github/rest-read.test-support.mts";
import { addPrShepherdMarker } from "../../src/comments/marker.mts";

export const message = "Fixed.";

/**
 * Answers the first GraphQL mutation with `payload`, then confirms the reply; recovery reads show
 * the marked reply once that first mutation went out.
 */
export async function harness(payload: string) {
  const state = { failed: false };
  await serve((request, response) => {
    if (request.path === "/user") return response.end('{"login":"agent"}');
    if (request.path !== "/graphql")
      return response.end(
        JSON.stringify([
          comment(11),
          { ...comment(1011, 11), body: addPrShepherdMarker(message), user: { login: "agent" } },
        ]),
      );
    if (String(request.body.query).includes("ReplyRecoveryEvidence")) {
      const requested = (request.body.variables as { ids: string[] }).ids;
      return response.end(
        JSON.stringify({
          data: {
            viewer: { login: "agent" },
            nodes: requested.map((id) => {
              const root = Number(id.split("_")[1]);
              const comments = [
                {
                  id: `PRRC_${root}`,
                  databaseId: root,
                  body: "root",
                  author: { login: "reviewer" },
                },
                ...(state.failed
                  ? [
                      {
                        id: `PRRC_${root + 1000}`,
                        databaseId: root + 1000,
                        body: addPrShepherdMarker(message),
                        author: { login: "agent" },
                      },
                    ]
                  : []),
              ];
              return {
                id,
                pullRequest: { number: 101, repository: { nameWithOwner: "octocat/hello-world" } },
                comments: {
                  totalCount: comments.length,
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: comments,
                },
              };
            }),
          },
        }),
      );
    }
    if (!state.failed) {
      state.failed = true;
      return response.end(payload);
    }
    return response.end('{"data":{"p0":{"comment":{"id":"new"}}}}');
  });
}
