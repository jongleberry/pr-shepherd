import { describe, expect, it } from "vitest";
import {
  graphqlStackQueueRequirement,
  restQueueRequirement,
  stackLinearHistoryRequirement,
} from "./poll-summary-rest-queue.mts";

describe("stack linear-history requirement", () => {
  const stack = { number: 9, size: 2, baseRefName: "main" };
  const baseRef = (type?: string) => ({
    branchProtectionRule: null,
    rules: {
      nodes: type ? [{ type, parameters: null }] : [],
      pageInfo: { hasNextPage: false },
    },
  });

  it("states a positive rule on a REST row and a GraphQL native-stack row", () => {
    expect(
      stackLinearHistoryRequirement({
        baseRef: baseRef("REQUIRED_LINEAR_HISTORY"),
        stack: null,
        transport: "rest",
      }),
    ).toBe(true);
    expect(
      stackLinearHistoryRequirement({ baseRef: baseRef("REQUIRED_LINEAR_HISTORY"), stack }),
    ).toBe(true);
  });

  it("omits it when the rule is absent or a GraphQL row is not a native stack", () => {
    expect(stackLinearHistoryRequirement({ baseRef: baseRef(), stack })).toBeUndefined();
    expect(
      stackLinearHistoryRequirement({ baseRef: baseRef("REQUIRED_LINEAR_HISTORY"), stack: null }),
    ).toBeUndefined();
  });
});

describe("REST queue requirement completeness", () => {
  it.each([null, { nodes: [], pageInfo: { hasNextPage: true } }, { nodes: [] }])(
    "preserves unknown policy for missing or incomplete rules: %j",
    (rules) => {
      expect(
        restQueueRequirement({ baseRef: { branchProtectionRule: null, rules } }),
      ).toBeUndefined();
    },
  );

  it("keeps a positive queue rule even when classic protection is unavailable", () => {
    expect(
      restQueueRequirement({
        baseRef: {
          branchProtectionRule: null,
          rules: {
            nodes: [{ type: "MERGE_QUEUE", parameters: null }],
            pageInfo: { hasNextPage: false },
          },
        },
        transportUnavailable: [
          { field: "branchProtection", reason: "Classic branch protection unavailable (HTTP 403)" },
        ],
      }),
    ).toBe(true);
  });
});

describe("GraphQL stack queue requirement", () => {
  const stack = { number: 9, size: 2, baseRefName: "main" };
  const rules = (nodes: { type: string; parameters: null }[]) => ({
    branchProtectionRule: null,
    rules: { nodes, pageInfo: { hasNextPage: false } },
  });

  it("states the requirement only for native-stack rows with a base ref", () => {
    expect(graphqlStackQueueRequirement({ baseRef: rules([]), stack: null })).toBeUndefined();
    expect(graphqlStackQueueRequirement({ stack })).toBeUndefined();
    expect(graphqlStackQueueRequirement({ baseRef: rules([]), stack })).toBe(false);
  });

  it("reads a merge-queue rule or the queue flag", () => {
    const queued = rules([{ type: "MERGE_QUEUE", parameters: null }]);
    expect(graphqlStackQueueRequirement({ baseRef: queued, stack })).toBe(true);
    expect(
      graphqlStackQueueRequirement({ baseRef: rules([]), isMergeQueueEnabled: true, stack }),
    ).toBe(true);
  });
});
