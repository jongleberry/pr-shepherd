import { expect, describe, it, vi } from "vitest";
import { testConfig } from "../../test-helpers/config/test-config.mts";

vi.mock("../config/load.mts", () => ({ loadConfig: () => testConfig({}) }));

import notices from "../classify/standard/__fixtures__/notices.json" with { type: "json" };
import { freshSummaryRegression } from "../commands/iterate/fresh-summary-regression.mts";
import { summarizePollSummaryChecks } from "./poll-summary-checks.mts";
import { isCurrentSummaryReady } from "./poll-summary-readiness.mts";
import type { RawSummaryPr } from "./poll-summary-raw.mts";

const empty = { totalCount: 0, pageInfo: { hasPreviousPage: false }, nodes: [] };
const checkRun = (name: string, status: string, conclusion: string | null) => ({
  __typename: "CheckRun",
  id: `CR_${name}`,
  name,
  status,
  conclusion,
  detailsUrl: "",
  checkSuite: { status, workflowRun: null },
});

function raw(noticeName: string, required: string[], rulesKnown = true): RawSummaryPr {
  const nodes = [checkRun("test", "COMPLETED", "SUCCESS"), checkRun("CodeRabbit", "QUEUED", null)];
  return {
    number: 898,
    title: "Add a guard",
    state: "OPEN",
    isDraft: false,
    headRefOid: "a".repeat(40),
    baseRefName: "main",
    mergeable: "MERGEABLE",
    mergeStateStatus: "UNSTABLE",
    isInMergeQueue: false,
    mergeQueueEntry: null,
    stack: null,
    baseRef: {
      branchProtectionRule: null,
      rules: {
        pageInfo: { hasNextPage: !rulesKnown },
        nodes: [
          {
            type: "REQUIRED_STATUS_CHECKS",
            parameters: { requiredStatusChecks: required.map((context) => ({ context })) },
          },
        ],
      },
    },
    comments: {
      ...empty,
      nodes: [
        {
          id: "IC_1",
          isMinimized: true,
          author: { __typename: "Bot", login: "coderabbitai" },
          body: notices.find((fixture) => fixture.name === noticeName)!.body,
        },
      ],
    },
    reviews: empty,
    reviewThreads: empty,
    commits: {
      nodes: [
        {
          commit: {
            oid: "a".repeat(40),
            statusCheckRollup: {
              contexts: { totalCount: 2, pageInfo: { hasPreviousPage: false }, nodes },
            },
          },
        },
      ],
    },
  } as unknown as RawSummaryPr;
}

const baseRef = (required: string[], rulesKnown?: boolean) =>
  raw("coderabbit-rate-limit", required, rulesKnown).baseRef;

describe("compact summary — CodeRabbit queued behind its review limit", () => {
  it("is ready, names the check, and does not contradict a READY report", () => {
    const pr = raw("coderabbit-rate-limit", ["test"]);
    const checks = summarizePollSummaryChecks(pr);
    expect(checks).toEqual({ passing: 1, reviewLimitedNames: ["CodeRabbit"] });
    expect(isCurrentSummaryReady(pr, checks, {})).toBe(true);
    expect(freshSummaryRegression(pr, checks, "UNSTABLE")).toBeUndefined();
  });

  it.each([
    ["a review is in progress", raw("coderabbit-review-progress", ["test"])],
    ["the check is required", raw("coderabbit-rate-limit", ["test", "CodeRabbit"])],
    ["the branch rules are incomplete", raw("coderabbit-rate-limit", ["test"], false)],
  ])("waits when %s", (_name, pr) => {
    const checks = summarizePollSummaryChecks(pr);
    expect(checks).toEqual({ passing: 1, inProgress: 1 });
    expect(isCurrentSummaryReady(pr, checks, {})).toBe(false);
    expect(freshSummaryRegression(pr, checks, "UNSTABLE")).toMatch(/queued or in progress/);
  });

  it("does not contradict a report whose notice is older than the comments it reads", () => {
    const limited = ["CodeRabbit"];
    const regression = (change: (pr: RawSummaryPr) => void = () => {}) => {
      const pr = raw("coderabbit-rate-limit", ["test"]);
      pr.comments = { totalCount: 101, pageInfo: { hasPreviousPage: true }, nodes: [] };
      change(pr);
      return freshSummaryRegression(
        pr,
        summarizePollSummaryChecks(pr),
        "UNSTABLE",
        undefined,
        limited,
      );
    };
    const runs = (pr: RawSummaryPr) =>
      pr.commits.nodes[0]!.commit.statusCheckRollup!.contexts.nodes as { status: string }[];
    expect(regression()).toBeUndefined();
    // Every comment was read, a progress notice is visible, the review started, or another check is pending: still a regression.
    expect(regression((pr) => (pr.comments.pageInfo.hasPreviousPage = false))).toMatch(/queued/);
    const progress = raw("coderabbit-review-progress", ["test"]).comments.nodes;
    expect(regression((pr) => (pr.comments.nodes = progress))).toMatch(/queued/);
    expect(regression((pr) => (runs(pr)[1]!.status = "IN_PROGRESS"))).toMatch(/queued/);
    expect(
      regression((pr) => Object.assign(runs(pr)[0]!, checkRun("test", "QUEUED", null))),
    ).toMatch(/queued/);
  });

  it.each([
    ["became required", (pr: RawSummaryPr) => (pr.baseRef = baseRef(["CodeRabbit"]))],
    ["has incomplete branch rules", (pr: RawSummaryPr) => (pr.baseRef = baseRef([], false))],
    [
      "is a merge-group check",
      (pr: RawSummaryPr) => {
        const { statusCheckRollup } = pr.commits.nodes[0]!.commit;
        pr.mergeQueueEntry = {
          headCommit: { statusCheckRollup },
        } as unknown as RawSummaryPr["mergeQueueEntry"];
      },
    ],
  ])("counts an unseen notice's check as a regression when it %s", (_name, change) => {
    const pr = raw("coderabbit-rate-limit", ["test"]);
    pr.comments = { totalCount: 101, pageInfo: { hasPreviousPage: true }, nodes: [] };
    const regression = () =>
      freshSummaryRegression(pr, summarizePollSummaryChecks(pr), "UNSTABLE", undefined, [
        "CodeRabbit",
      ]);
    expect(regression()).toBeUndefined();
    change(pr);
    expect(regression()).toMatch(/queued or in progress/);
  });

  it("honors a stack trunk's required contexts", () => {
    const pr = raw("coderabbit-rate-limit", ["test"]);
    expect(summarizePollSummaryChecks(pr, ["CodeRabbit"]).inProgress).toBe(1);
  });
});
