import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RepoInfo } from "../github/client.mts";
import { getGithubTransport, runWithGithubTransport } from "../github/transport.mts";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const reads: string[] = [];
let graphqlRead: () => Promise<unknown>;

vi.mock("../github/rest-stack-read.mts", () => ({
  readRestStackMembership: vi.fn(async () => ({
    number: 9,
    node_id: "S_9",
    base: { ref: "main" },
    pull_requests: [{ number: 1 }],
  })),
  readRestStackTopology: vi.fn(async () => ({
    stackNumber: 9,
    ordered: [
      {
        number: 1,
        state: "OPEN",
        headRefName: "layer-1",
        headRefOid: HEAD,
        baseRefName: "main",
        baseRefOid: BASE,
      },
    ],
  })),
}));

vi.mock("../github/poll-summary.mts", () => ({
  fetchRawSummaryPr: vi.fn(async () => {
    reads.push(getGithubTransport());
    if (getGithubTransport() === "graphql") await graphqlRead();
    return { headRefOid: HEAD, baseRefOid: BASE, transport: getGithubTransport() };
  }),
}));

// A receipt earned over GraphQL matches only the GraphQL snapshot's evidence.
vi.mock("../github/poll-summary-projector.mts", () => ({
  summarizePollSummaryPr: vi.fn(async (raw: { transport: string }) => ({
    readyReceipt: raw.transport === "graphql",
  })),
}));

import { validateRestStackMergeReadiness } from "./rest-stack-merge-readiness.mts";

const repo: RepoInfo = { owner: "acme", name: "widgets" };
const guard = {
  number: 9,
  baseRefName: "main",
  prefix: [{ pr: 1, headRefName: "layer-1", headRefOid: HEAD, baseRefName: "main" }],
};
const validate = () =>
  runWithGithubTransport("rest", () => validateRestStackMergeReadiness(1, repo, HEAD, guard));

describe("stack merge readiness with receipts earned over GraphQL", () => {
  beforeEach(() => {
    reads.length = 0;
    graphqlRead = async () => undefined;
  });

  it("accepts a layer whose receipt matches only the GraphQL snapshot", async () => {
    await expect(validate()).resolves.toBeUndefined();
    expect(reads).toEqual(["rest", "graphql"]);
  });

  it("leaves the layer unproven when the GraphQL read fails", async () => {
    graphqlRead = async () => {
      throw new Error("GraphQL refused");
    };
    await expect(validate()).rejects.toThrow("PR #1 has no current Shepherd READY receipt");
    expect(reads).toEqual(["rest", "graphql"]);
  });
});
