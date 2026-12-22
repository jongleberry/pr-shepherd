import { describe, it, expect } from "vitest";
import {
  registerHooks,
  REPO,
  makeRawPr,
  makeResponse,
  mockGraphqlWithRateLimit,
} from "../../test-helpers/github/batch.test-support.mts";
import { fetchPrBatch } from "./batch.mts";

registerHooks();

describe("fetchPrBatch — changesRequestedReviews pagination", () => {
  it("paginates backward when hasPreviousPage is true", async () => {
    const firstPage = makeRawPr({
      changesRequestedReviews: {
        pageInfo: { hasPreviousPage: true, startCursor: "cursor-cr" },
        nodes: [
          {
            id: "PRR_CR_2",
            author: { login: "alice" },
            body: "Fix this",
            url: "https://example.test/r2",
          },
        ],
      },
    });
    const prevPage = makeRawPr({
      changesRequestedReviews: {
        pageInfo: { hasPreviousPage: false, startCursor: null },
        nodes: [
          {
            id: "PRR_CR_1",
            author: { login: "bob" },
            body: "Fix that",
            url: "https://example.test/r1",
          },
        ],
      },
    });
    mockGraphqlWithRateLimit
      .mockResolvedValueOnce(makeResponse(firstPage))
      .mockResolvedValueOnce(makeResponse(prevPage));

    const { data } = await fetchPrBatch(42, REPO);
    expect(data.changesRequestedReviews.map((r) => [r.id, r.url])).toEqual([
      ["PRR_CR_1", "https://example.test/r1"],
      ["PRR_CR_2", "https://example.test/r2"],
    ]);
  });
});
