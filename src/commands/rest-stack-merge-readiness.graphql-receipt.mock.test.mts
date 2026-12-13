import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RepoInfo } from "../github/client.mts";
import { getGithubTransport, runWithGithubTransport } from "../github/transport.mts";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const reads: string[] = [];
let rawHead = HEAD;
let rawBase = BASE;
let graphqlReceipt = true;
let graphqlHead: string | undefined;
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
    return {
      headRefOid: getGithubTransport() === "graphql" ? (graphqlHead ?? rawHead) : rawHead,
      baseRefOid: rawBase,
      transport: getGithubTransport(),
    };
  }),
}));

// A receipt earned over GraphQL matches only the GraphQL snapshot's evidence.
vi.mock("../github/poll-summary-projector.mts", () => ({
  summarizePollSummaryPr: vi.fn(async (raw: { transport: string }) => ({
    readyReceipt: raw.transport === "graphql" && graphqlReceipt,
  })),
}));

import {
  StackNotReadyError,
  validateRestStackMergeReadiness,
} from "./rest-stack-merge-readiness.mts";
import { EXIT, ShepherdError } from "../exit-codes.mts";
import { GitHubRequestError } from "../github/errors.mts";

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
    rawHead = HEAD;
    rawBase = BASE;
    graphqlReceipt = true;
    graphqlHead = undefined;
  });

  it("reports a moved head, not a missing receipt, when the layer changes during the read", async () => {
    rawHead = "c".repeat(40);
    const rejected = (await validate().catch((error: unknown) => error)) as Error;
    expect(rejected.message).toContain(
      "PR #1 changed head or base while validating merge readiness (head: stack read aaaaaaaa, now cccccccc)",
    );
    expect(rejected.message).not.toContain("no current Shepherd READY receipt");
    expect(reads).toEqual(["rest"]);
  });

  it("reports a missing receipt when neither the REST nor the GraphQL snapshot matches", async () => {
    graphqlReceipt = false;
    const rejected = (await validate().catch((error: unknown) => error)) as Error;
    expect(rejected.message).toContain("PR #1 has no current Shepherd READY receipt");
    expect(reads).toEqual(["rest", "graphql"]);
  });

  it("reports a moved head, not a missing receipt, when the layer moves during the GraphQL retry", async () => {
    graphqlReceipt = false;
    graphqlHead = "c".repeat(40);
    const rejected = (await validate().catch((error: unknown) => error)) as Error;
    expect(rejected.message).toContain(
      "PR #1 changed head or base while validating merge readiness (head: stack read aaaaaaaa, now cccccccc)",
    );
    expect(rejected.message).not.toContain("no current Shepherd READY receipt");
    expect(reads).toEqual(["rest", "graphql"]);
  });

  it("names both head and base when both moved", async () => {
    rawHead = "c".repeat(40);
    rawBase = "d".repeat(40);
    const rejected = (await validate().catch((error: unknown) => error)) as Error;
    expect(rejected.message).toContain(
      "head: stack read aaaaaaaa, now cccccccc; base: stack read bbbbbbbb, now dddddddd",
    );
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

  it.each([
    [403, EXIT.NOPERM],
    [502, EXIT.TEMPFAIL],
  ])("keeps the exit code of a GraphQL re-read that answered %i", async (status, code) => {
    const cause = new GitHubRequestError("GraphQL failed", { status });
    expect(cause.exitCode).toBe(code);
    graphqlRead = async () => {
      throw cause;
    };
    const rejected = (await validate().catch((error: unknown) => error)) as ShepherdError;
    expect(rejected).not.toBeInstanceOf(StackNotReadyError);
    expect(rejected.exitCode).toBe(code);
    expect(rejected.cause).toBe(cause);
  });

  it("keeps the unavailable exit code when the re-read failed without one", async () => {
    graphqlRead = async () => {
      throw new Error("GraphQL refused");
    };
    const rejected = (await validate().catch((error: unknown) => error)) as ShepherdError;
    expect(rejected.exitCode).toBe(EXIT.UNAVAILABLE);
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
