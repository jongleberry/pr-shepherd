import { beforeEach, describe, it, expect, vi } from "vitest";

const {
  mockFetchRawSummaryPr,
  mockFingerprintRawSummaryPr,
  mockSummarizePollSummaryPr,
  mockHydrateAnnotationTotals,
} = vi.hoisted(() => ({
  mockFetchRawSummaryPr: vi.fn(),
  mockFingerprintRawSummaryPr: vi.fn(),
  mockSummarizePollSummaryPr: vi.fn(),
  mockHydrateAnnotationTotals: vi.fn(),
}));

vi.mock("../../src/github/poll-summary-annotation-probe.mts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/github/poll-summary-annotation-probe.mts")>()),
  hydrateAnnotationTotals: mockHydrateAnnotationTotals,
}));

vi.mock("../../src/github/poll-summary.mts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/github/poll-summary.mts")>()),
  fetchRawSummaryPr: mockFetchRawSummaryPr,
}));
vi.mock("../../src/github/poll-summary-fingerprint.mts", () => ({
  fingerprintRawSummaryPr: mockFingerprintRawSummaryPr,
}));
vi.mock("../../src/github/poll-summary-projector.mts", () => ({
  summarizePollSummaryPr: mockSummarizePollSummaryPr,
}));
import {
  registerIterateHooks,
  mockWriteReadyReceipt,
  makeOpts,
  makeReport,
  mockClearReadyReceipt,
  mockReadReadyReceipt,
  mockRunCheck,
  mockUpdateReadyDelay,
} from "../../test-helpers/commands/iterate-test-support.mts";
import { runIterate } from "./iterate/index.mts";

registerIterateHooks();

// Issue #885: the layer has more review threads than the compact window, its repository
// requires conversation resolution, and an optional check keeps it UNSTABLE.
const empty = { totalCount: 0, pageInfo: { hasPreviousPage: false }, nodes: [] };
const raw = {
  state: "OPEN",
  isDraft: false,
  mergeable: "MERGEABLE",
  mergeStateStatus: "UNSTABLE",
  headRefOid: "head-1",
  baseRefOid: "base-1",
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
};

beforeEach(() => {
  mockFetchRawSummaryPr.mockReset().mockResolvedValue(raw);
  mockFingerprintRawSummaryPr.mockReset().mockReturnValue("fp-1");
  mockSummarizePollSummaryPr.mockReset().mockResolvedValue({
    checks: {},
    review: { incomplete: true },
  });
  mockHydrateAnnotationTotals.mockReset().mockResolvedValue(undefined);
  mockWriteReadyReceipt.mockReset().mockResolvedValue(undefined);
  mockUpdateReadyDelay.mockResolvedValue({
    isReady: true,
    shouldCancel: true,
    remainingSeconds: 0,
  });
  // GraphQL answers the summary in the same request as the full check.
  mockRunCheck.mockImplementation(async (_opts, context) => {
    context?.setReceiptSummary(raw as never);
    return report;
  });
});

const report = makeReport({
  status: "READY",
  headSha: "head-1",
  baseRefOid: "base-1",
  mergeStatus: {
    ...makeReport().mergeStatus,
    mergeStateStatus: "UNSTABLE",
    mergeRequirements: {
      approvals: { current: 1, requiredCount: 1 },
      conversationsResolved: { resolved: true, unresolvedCount: 0, required: true },
      stack: { number: 7, size: 2, position: 1, baseRefName: "main" },
    },
  },
});

describe("receipt for a layer whose threads overflow the compact window", () => {
  it("is written from the READY one-PR check, which read every thread", async () => {
    await runIterate(makeOpts());
    expect(mockHydrateAnnotationTotals).toHaveBeenCalledTimes(1);
    expect(mockWriteReadyReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        headRefOid: "head-1",
        readinessFingerprint: "fp-1",
        allThreadsResolved: true,
      }),
    );
  });

  it("is not written when the full check found an unresolved thread that is not work", async () => {
    const unresolved = makeReport({
      ...report,
      mergeStatus: {
        ...report.mergeStatus,
        mergeRequirements: {
          ...report.mergeStatus.mergeRequirements!,
          conversationsResolved: { resolved: false, unresolvedCount: 1, required: true },
        },
      },
    });
    mockRunCheck.mockImplementation(async (_opts, context) => {
      context?.setReceiptSummary(raw as never);
      return unresolved;
    });
    await runIterate(makeOpts());
    expect(mockWriteReadyReceipt).not.toHaveBeenCalled();
    expect(mockHydrateAnnotationTotals).not.toHaveBeenCalled();
  });

  it("withdraws a stored marker once a full check finds an unresolved thread", async () => {
    const stored = storedMarked();
    mockReadReadyReceipt.mockResolvedValue(stored);
    mockRunCheck.mockResolvedValue(unresolvedReport());
    await runIterate(makeOpts());
    const { allThreadsResolved: _marker, ...withdrawn } = stored;
    expect(mockWriteReadyReceipt).toHaveBeenCalledWith(withdrawn);
  });

  it("clears the receipt when withdrawing the marker fails", async () => {
    mockReadReadyReceipt.mockResolvedValue(storedMarked());
    mockRunCheck.mockResolvedValue(unresolvedReport());
    mockWriteReadyReceipt.mockRejectedValueOnce(new Error("disk full"));
    await runIterate(makeOpts());
    expect(mockClearReadyReceipt).toHaveBeenCalledWith({ owner: "owner", repo: "repo", pr: 42 });
  });

  it("is not written from a later summary read, which the full check never saw", async () => {
    mockRunCheck.mockResolvedValue(report);
    const result = await runIterate(makeOpts());
    expect(mockFetchRawSummaryPr).toHaveBeenCalled();
    expect(mockWriteReadyReceipt).not.toHaveBeenCalled();
    expect(result.action === "wait" && result.log).toContain("fresh summary is not ready");
  });

  it("is not written when PR comments also overflow the compact window", async () => {
    const overflowing = { ...raw, comments: { ...empty, pageInfo: { hasPreviousPage: true } } };
    mockRunCheck.mockImplementation(async (_opts, context) => {
      context?.setReceiptSummary(overflowing as never);
      return report;
    });
    const result = await runIterate(makeOpts());
    expect(mockWriteReadyReceipt).not.toHaveBeenCalled();
    expect(result.action === "wait" && result.log).toContain("fresh summary is not ready");
  });
});

function storedMarked() {
  return {
    version: 1 as const,
    owner: "owner",
    repo: "repo",
    pr: 42,
    headRefOid: "head-1",
    baseRefOid: "base-1",
    status: "READY" as const,
    isDraft: false as const,
    readinessFingerprint: "fp-1",
    allThreadsResolved: true as const,
    recordedAtUnix: 1,
  };
}

function unresolvedReport() {
  return makeReport({
    ...report,
    mergeStatus: {
      ...report.mergeStatus,
      mergeRequirements: {
        ...report.mergeStatus.mergeRequirements!,
        conversationsResolved: { resolved: false, unresolvedCount: 1, required: true },
      },
    },
  });
}
