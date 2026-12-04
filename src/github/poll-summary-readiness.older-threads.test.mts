import { describe, expect, it } from "vitest";
import { isCurrentSummaryReady } from "./poll-summary-readiness.mts";
import { summarizePollSummaryChecks } from "./poll-summary-checks.mts";
import type { RawSummaryPr } from "./poll-summary-raw.mts";

// Issue #885: a PR with more review threads than the compact window, on a repository that
// requires conversation resolution, and a merge state other than CLEAN (an optional check).
const empty = { totalCount: 0, pageInfo: { hasPreviousPage: false }, nodes: [] };
const thread = (id: string, olderReplies = false) => ({
  id,
  isResolved: true,
  isOutdated: false,
  path: "file.mts",
  comments: { totalCount: 1, pageInfo: { hasPreviousPage: olderReplies }, nodes: [] },
});

function snapshot(overrides: Partial<RawSummaryPr> = {}): RawSummaryPr {
  return {
    number: 42,
    title: "Ready PR",
    url: "https://github.com/acme/widgets/pull/42",
    state: "OPEN",
    isDraft: false,
    viewerCanUpdate: true,
    headRefName: "feature",
    headRefOid: "a".repeat(40),
    baseRefName: "main",
    baseRefOid: "b".repeat(40),
    reviewDecision: "APPROVED",
    mergeQueueEntry: null,
    stack: null,
    stackEntry: null,
    comments: empty,
    reviews: empty,
    commits: { nodes: [] },
    isInMergeQueue: false,
    mergeable: "MERGEABLE",
    mergeStateStatus: "UNSTABLE",
    baseRef: {
      branchProtectionRule: null,
      rules: {
        nodes: [{ type: "PULL_REQUEST", parameters: { requiredReviewThreadResolution: true } }],
      },
    },
    reviewThreads: { totalCount: 41, pageInfo: { hasPreviousPage: true }, nodes: [thread("t1")] },
    ...overrides,
  };
}

const ready = (pr: RawSummaryPr, olderThreadsSettled: boolean, actionable?: number) =>
  isCurrentSummaryReady(
    pr,
    summarizePollSummaryChecks(pr),
    { incomplete: true, ...(actionable && { actionable }) },
    { olderThreadsSettled },
  );

describe("older review threads outside the compact window", () => {
  it("stays not ready on the compact sample alone", () => {
    expect(ready(snapshot(), false)).toBe(false);
  });

  it("is ready when a full one-PR check settled the older threads", () => {
    expect(ready(snapshot(), true)).toBe(true);
  });

  it.each([
    ["comments overflow", { comments: { ...empty, pageInfo: { hasPreviousPage: true } } }],
    ["reviews overflow", { reviews: { ...empty, pageInfo: { hasPreviousPage: true } } }],
    ["review nodes are unread", { unreadNodes: { feedback: true } }],
    [
      "a sampled thread omits older replies",
      {
        reviewThreads: {
          totalCount: 41,
          pageInfo: { hasPreviousPage: true },
          nodes: [thread("t1", true)],
        },
      },
    ],
  ] as const)("stays not ready when %s", (_label, overrides) => {
    expect(ready(snapshot(overrides as Partial<RawSummaryPr>), true)).toBe(false);
  });

  it("stays not ready when a sampled thread is still review work", () => {
    expect(ready(snapshot(), true, 1)).toBe(false);
  });
});
