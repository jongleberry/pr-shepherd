import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../state/seen-comments.mts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../state/seen-comments.mts")>();
  return { ...actual, loadSeenMap: vi.fn().mockResolvedValue(new Map()) };
});
vi.mock("../classify/loader.mts", () => ({ loadClassifyRules: vi.fn().mockResolvedValue([]) }));
vi.mock("../state/ready-receipts.mts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../state/ready-receipts.mts")>();
  return { ...actual, readReadyReceipt: vi.fn() };
});

import { readReadyReceipt } from "../state/ready-receipts.mts";
import { fingerprintRawSummaryPr } from "./poll-summary-fingerprint.mts";
import { summarizePollSummaryPr } from "./poll-summary-projector.mts";
import type { RawSummaryPr } from "./poll-summary-raw.mts";

// Issue #885: a stack layer with more threads than the compact window certifies from its
// one-PR receipt instead of staying incomplete.
const repo = { owner: "acme", name: "widgets" };
const empty = { totalCount: 0, pageInfo: { hasPreviousPage: false }, nodes: [] };
const head = "a".repeat(40);
const base = "b".repeat(40);

function raw(overrides: Partial<RawSummaryPr> = {}): RawSummaryPr {
  return {
    number: 42,
    title: "Layer",
    url: "https://github.com/acme/widgets/pull/42",
    state: "OPEN",
    updatedAt: "2026-12-04T10:00:00Z",
    isDraft: false,
    viewerCanUpdate: true,
    headRefName: "feature",
    headRefOid: head,
    baseRefName: "main",
    baseRefOid: base,
    mergeable: "MERGEABLE",
    mergeStateStatus: "UNSTABLE",
    reviewDecision: "APPROVED",
    isInMergeQueue: false,
    mergeQueueEntry: null,
    stack: { number: 7, size: 1, baseRefName: "main" },
    stackEntry: { position: 1 },
    comments: empty,
    reviews: empty,
    reviewThreads: { totalCount: 41, pageInfo: { hasPreviousPage: true }, nodes: [] },
    commits: { nodes: [] },
    baseRef: {
      branchProtectionRule: null,
      rules: {
        nodes: [{ type: "PULL_REQUEST", parameters: { requiredReviewThreadResolution: true } }],
      },
    },
    ...overrides,
  };
}

const receipt = (headRefOid: string, allThreadsResolved = true, baseRefOid = base) => ({
  version: 1 as const,
  owner: repo.owner,
  repo: repo.name,
  pr: 42,
  headRefOid,
  baseRefOid,
  status: "READY" as const,
  isDraft: false as const,
  readinessFingerprint: fingerprintRawSummaryPr(raw())!,
  ...(allThreadsResolved && { allThreadsResolved: true as const }),
  recordedAtUnix: 1,
});

beforeEach(() => vi.mocked(readReadyReceipt).mockReset());

describe("receipt for a layer whose threads overflow the compact window", () => {
  it("is current when the one-PR receipt matches the head and fingerprint", async () => {
    vi.mocked(readReadyReceipt).mockResolvedValue(receipt(head));
    const item = await summarizePollSummaryPr(raw(), repo, { stackPrNumber: 42, merge: true });
    expect(item.review?.incomplete).toBe(true);
    expect(item.readyReceipt).toBe(true);
  });

  it("is not current from a receipt that does not record reading every thread", async () => {
    vi.mocked(readReadyReceipt).mockResolvedValue(receipt(head, false));
    const item = await summarizePollSummaryPr(raw(), repo, { stackPrNumber: 42, merge: true });
    expect(item.readyReceipt).toBeUndefined();
  });

  it("is not current from a receipt for another base", async () => {
    vi.mocked(readReadyReceipt).mockResolvedValue(receipt(head, true, "c".repeat(40)));
    const item = await summarizePollSummaryPr(raw(), repo, { stackPrNumber: 42, merge: true });
    expect(item.readyReceipt).toBeUndefined();
  });

  it("is not current without a receipt for this head", async () => {
    vi.mocked(readReadyReceipt).mockResolvedValue(receipt("c".repeat(40)));
    const item = await summarizePollSummaryPr(raw(), repo, { stackPrNumber: 42, merge: true });
    expect(item.readyReceipt).toBeUndefined();
  });

  it("is not current when the annotation probe fails, since nothing proves the PR unchanged", async () => {
    vi.mocked(readReadyReceipt).mockResolvedValue(receipt(head));
    const item = await summarizePollSummaryPr(
      raw({
        updatedAt: "2026-12-04T10:05:00Z",
        [Symbol.for("prShepherd.annotationProbeUnavailable")]: true,
      } as Partial<RawSummaryPr>),
      repo,
      { stackPrNumber: 42, merge: true },
    );
    expect(item.readyReceipt).toBeUndefined();
  });

  it("is not current for a queued layer, which skips the BLOCKED check", async () => {
    vi.mocked(readReadyReceipt).mockResolvedValue(receipt(head));
    const queued = raw({ isInMergeQueue: true, mergeable: "UNKNOWN", mergeStateStatus: "BLOCKED" });
    const item = await summarizePollSummaryPr(queued, repo, { stackPrNumber: 42, merge: true });
    expect(item.readyReceipt).toBeUndefined();
  });

  it("is not current once the PR changes after the receipt", async () => {
    vi.mocked(readReadyReceipt).mockResolvedValue(receipt(head));
    const item = await summarizePollSummaryPr(raw({ updatedAt: "2026-12-04T10:05:00Z" }), repo, {
      stackPrNumber: 42,
      merge: true,
    });
    expect(item.readyReceipt).toBeUndefined();
  });
});
