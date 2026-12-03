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
    await expect(validate()).resolves.toEqual([{ pr: 1, headRefOid: expect.any(String) }]);
    expect(reads).toEqual(["rest", "graphql"]);
  });

  it("reports an unverified receipt with the error when the GraphQL read fails", async () => {
    graphqlRead = async () => {
      throw new Error("GraphQL refused");
    };
    const rejected = (await validate().catch((error: unknown) => error)) as Error;
    expect(rejected.message).toContain(
      "PR #1 READY receipt could not be verified because the GraphQL re-read failed (GraphQL refused)",
    );
    expect(rejected.message).not.toContain("has no current Shepherd READY receipt");
    expect(reads).toEqual(["rest", "graphql"]);
  });

  it("keeps a multi-line GraphQL error on one redacted, bounded line", async () => {
    graphqlRead = async () => {
      throw new Error(`denied\u2028\u202e\u001b[2Jfake: Bearer abc123\u0085\r\n${"x".repeat(500)}`);
    };
    const rejected = (await validate().catch((error: unknown) => error)) as Error;
    const detail = /re-read failed \((.*?)\); wait/s.exec(rejected.message)?.[1] ?? "";
    expect(detail).toMatch(/^denied \[2Jfake: \[REDACTED\] x+$/);
    expect(detail.length).toBeLessThanOrEqual(200);
  });
});
