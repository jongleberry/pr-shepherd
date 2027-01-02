import { expect, it } from "vitest";
import { formatPollSummaryResult } from "./poll-summary-formatter.mts";

it("names a check queued behind a review limit on its multi-PR row", () => {
  const text = formatPollSummaryResult({
    mode: "summary",
    repo: "acme/widgets",
    selection: { kind: "prs", requested: [42] },
    reason: "timeout",
    prs: [
      {
        pr: 42,
        repo: "acme/widgets",
        title: "Widgets",
        url: "https://github.com/acme/widgets/pull/42",
        action: "wait",
        reasons: [],
        state: "OPEN",
        mergeable: "MERGEABLE",
        mergeStateStatus: "UNSTABLE",
        headRefName: "widgets",
        headRefOid: "a".repeat(40),
        baseRefName: "main",
        checks: { passing: 1, reviewLimitedNames: ["CodeRabbit"] },
      },
    ],
  });
  expect(text).toContain("  - checks: 1 passing\n");
  expect(text).toContain("  - **not waiting** `CodeRabbit` (review limit reached)");
});
