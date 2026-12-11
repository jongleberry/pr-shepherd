import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../state/seen-comments.mts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../state/seen-comments.mts")>();
  return { ...actual, loadSeenMap: vi.fn().mockResolvedValue(new Map()) };
});
vi.mock("../state/ready-receipts.mts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../state/ready-receipts.mts")>();
  return { ...actual, readReadyReceipt: vi.fn() };
});

import { readReadyReceipt } from "../state/ready-receipts.mts";
import { fingerprintRawSummaryPr } from "./poll-summary-fingerprint.mts";
import { summarizePollSummaryPr } from "./poll-summary-projector.mts";
import type { RawSummaryPr } from "./poll-summary-raw.mts";

const repo = { owner: "acme", name: "widgets" };
const empty = { totalCount: 0, pageInfo: { hasPreviousPage: false }, nodes: [] };
const head = "a".repeat(40);
const base = "b".repeat(40);
const enabledAt = "2026-12-10T12:00:00Z";
const enabledAtUnix = Date.parse(enabledAt) / 1000;

function raw(overrides: Partial<RawSummaryPr> = {}): RawSummaryPr {
  return {
    number: 42,
    title: "Stack layer",
    url: "https://github.com/acme/widgets/pull/42",
    state: "OPEN",
    updatedAt: "2026-12-10T10:00:00Z",
    isDraft: false,
    viewerCanUpdate: true,
    headRefName: "feature",
    headRefOid: head,
    baseRefName: "main",
    baseRefOid: base,
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: "APPROVED",
    isInMergeQueue: false,
    mergeQueueEntry: null,
    stack: { number: 7, size: 2, baseRefName: "main" },
    stackEntry: { position: 1 },
    comments: empty,
    reviews: empty,
    reviewThreads: empty,
    commits: { nodes: [] },
    ...overrides,
  };
}

/** A current READY receipt for the row `raw(overrides)` reads, before any auto-merge request. */
function receiptFor(overrides: Partial<RawSummaryPr> = {}) {
  vi.mocked(readReadyReceipt).mockResolvedValue({
    version: 1,
    owner: repo.owner,
    repo: repo.name,
    pr: 42,
    headRefOid: head,
    baseRefOid: base,
    status: "READY",
    isDraft: false,
    readinessFingerprint: fingerprintRawSummaryPr(raw(overrides))!,
    recordedAtUnix: 1,
  });
}

beforeEach(() => {
  vi.mocked(readReadyReceipt).mockReset();
  receiptFor();
});

describe("stack rows report an active auto-merge request (issue 950)", () => {
  it.each([
    [
      "GraphQL",
      {},
      {
        batchAutoMergeRequest: {
          enabledAt,
          mergeMethod: "SQUASH",
          enabledBy: { login: "octocat" },
        },
      },
    ],
    [
      "REST",
      { transport: "rest" as const },
      {
        autoMergeRequest: { enabledAtUnix, mergeMethod: "squash", enabledBy: "octocat" },
      },
    ],
  ])(
    "shows a request enabled after the last read, with the receipt and head unchanged (%s)",
    async (_transport, transport: Partial<RawSummaryPr>, enabled: Partial<RawSummaryPr>) => {
      receiptFor(transport);
      const before = await summarizePollSummaryPr(raw(transport), repo, { stackPrNumber: 7 });
      expect(before).toMatchObject({ readyReceipt: true, headRefOid: head });
      expect(before).not.toHaveProperty("autoMergeRequest");

      const after = await summarizePollSummaryPr(raw({ ...transport, ...enabled }), repo, {
        stackPrNumber: 7,
      });

      expect(after).toMatchObject({
        readyReceipt: true,
        headRefOid: head,
        autoMergeRequest: {
          enabledAtUnix,
          mergeMethod: expect.stringMatching(/^squash$/i),
          enabledBy: "octocat",
        },
      });
    },
  );

  it("routes a merge read of a GraphQL row with an active request to wait", async () => {
    const item = await summarizePollSummaryPr(
      raw({ batchAutoMergeRequest: { enabledAt, mergeMethod: "SQUASH" } }),
      repo,
      { stackPrNumber: 7, merge: true },
    );
    expect(item).toMatchObject({ action: "wait", reasons: ["already-auto-merging"] });
  });
});
