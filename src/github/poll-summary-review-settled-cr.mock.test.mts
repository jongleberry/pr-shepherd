import { describe, expect, it, vi } from "vitest";
import type { RawSummaryPr } from "./poll-summary-raw.mts";
import { latestApprovedLogins } from "./batch-parser-helpers.mts";
import { raw } from "../../test-helpers/github/poll-summary-review-raw.mts";
import { runWithGithubTransport } from "./transport.mts";

vi.mock("../classify/loader.mts", () => ({ loadClassifyRules: vi.fn().mockResolvedValue([]) }));
vi.mock("../config/load.mts", async (importOriginal) => {
  const { testConfig } = await import("../../test-helpers/config/test-config.mts");
  return {
    ...(await importOriginal<typeof import("../config/load.mts")>()),
    loadConfig: () => testConfig({}),
  };
});

import { evaluatePollSummaryReview } from "./poll-summary-review.mts";

// no-mistakes#5486 (issue #883): a bot's two older CHANGES_REQUESTED reviews, then its latest
// review dismissed. The full check drops both, so the summary must too, or a stack layer's READY
// receipt never certifies.
describe("changes-requested reviews whose author's latest review settles them", () => {
  const changesRequested = (id: string) => ({
    id,
    state: "CHANGES_REQUESTED",
    body: `please change ${id}`,
    isMinimized: false,
    author: { login: "coderabbitai", __typename: "Bot" },
  });
  const withLatest = (state: string) =>
    ({
      ...raw({ reviews: [changesRequested("cr1"), changesRequested("cr2")] }),
      latestReviews: { nodes: [{ author: { login: "coderabbitai" }, state }] },
    }) as RawSummaryPr;

  it.each([
    ["DISMISSED", undefined],
    ["APPROVED", undefined],
    ["COMMENTED", 2],
  ])("counts actionable reviews when the latest review is %s", async (latest, actionable) => {
    const settled = latestApprovedLogins([{ login: "coderabbitai", state: latest }]);
    expect(settled.has("coderabbitai")).toBe(actionable === undefined);
    const { review } = await runWithGithubTransport("graphql", () =>
      evaluatePollSummaryReview(withLatest(latest), new Map(), true),
    );
    expect(review.actionable).toBe(actionable);
  });

  it("settles them when the latest review spells the login in another case", async () => {
    const input = {
      ...withLatest("DISMISSED"),
      latestReviews: { nodes: [{ author: { login: "CodeRabbitAI" }, state: "DISMISSED" }] },
    } as RawSummaryPr;
    expect(latestApprovedLogins([{ login: "CodeRabbitAI", state: "DISMISSED" }])).toEqual(
      new Set(["coderabbitai"]),
    );
    const { review } = await runWithGithubTransport("graphql", () =>
      evaluatePollSummaryReview(input, new Map(), true),
    );
    expect(review.actionable).toBeUndefined();
  });

  it("lets no review without an author settle, or be settled by, a reviewer named unknown", async () => {
    const authorless = { ...changesRequested("cr-null"), author: null };
    const named = {
      ...changesRequested("cr-unknown"),
      author: { login: "Unknown", __typename: "User" },
    };
    const input = {
      ...raw({ reviews: [authorless, named] }),
      latestReviews: {
        nodes: [
          { author: { login: "Unknown" }, state: "APPROVED" },
          { author: null, state: "DISMISSED" },
        ],
      },
    } as RawSummaryPr;
    const { review } = await runWithGithubTransport("graphql", () =>
      evaluatePollSummaryReview(input, new Map(), true),
    );
    // The authorless request still counts; the named reviewer's own approval settles theirs.
    expect(review.actionable).toBe(1);
  });

  it("keeps a request from a reviewer named Unknown when only an authorless review was dismissed", async () => {
    const named = {
      ...changesRequested("cr-unknown"),
      author: { login: "Unknown", __typename: "User" },
    };
    const input = {
      ...raw({ reviews: [named] }),
      latestReviews: { nodes: [{ author: null, state: "DISMISSED" }] },
    } as RawSummaryPr;
    const { review } = await runWithGithubTransport("graphql", () =>
      evaluatePollSummaryReview(input, new Map(), true),
    );
    expect(review.actionable).toBe(1);
  });
});
