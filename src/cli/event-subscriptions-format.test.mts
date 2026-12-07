import { describe, expect, it } from "vitest";
import { makeIterateResult } from "../../fixtures/cli-parser.iterate-fixtures.mts";
import type { PollSummaryResult } from "../types.mts";
import { formatEventSubscriptionLines } from "./event-subscriptions-format.mts";
import { formatIterateResult } from "./iterate-formatter.mts";
import { projectIterateLean, projectIterateVerbose } from "./formatters.mts";
import { formatPollSummaryResult } from "./poll-summary-formatter.mts";
import { formatStackOverview, projectStackOverview } from "./stack-overview.mts";

const kept = [{ repo: "acme/widgets", pr: 915, id: "sub_abc" }];
const line = "**events** gh subscription `sub_abc` for #915 kept (PR open)";

describe("event subscription status line", () => {
  it("renders one line per subscription, and nothing when there are none", () => {
    expect(formatEventSubscriptionLines(kept)).toEqual([line]);
    expect(formatEventSubscriptionLines([])).toEqual([]);
    expect(formatEventSubscriptionLines(undefined)).toEqual([]);
  });

  it("appears in text and JSON of an iterate result, and only when present", () => {
    const result = { ...makeIterateResult("wait"), eventSubscriptions: kept };
    expect(formatIterateResult(result)).toContain(line);
    expect(projectIterateLean(result)).toMatchObject({ eventSubscriptions: kept });
    expect(projectIterateVerbose(result)).toMatchObject({ eventSubscriptions: kept });
    const plain = makeIterateResult("wait");
    expect(formatIterateResult(plain)).not.toContain("**events**");
    expect(projectIterateLean(plain)).not.toHaveProperty("eventSubscriptions");
  });

  it("appears on a cancel that is neither merged nor closed", () => {
    const cancel = makeIterateResult("cancel");
    if (cancel.action !== "cancel") throw new Error("expected cancel fixture");
    const result = { ...cancel, reason: "stalled" as never, eventSubscriptions: kept };
    expect(formatIterateResult(result)).toContain(line);
  });

  it("appears in text and JSON of an aggregate and a stack overview", () => {
    const summary: PollSummaryResult = {
      mode: "summary",
      repo: "acme/widgets",
      selection: { kind: "prs", requested: [915] },
      reason: "timeout",
      prs: [],
      eventSubscriptions: kept,
    };
    expect(formatPollSummaryResult(summary)).toContain(line);
    expect(formatPollSummaryResult({ ...summary, eventSubscriptions: undefined })).not.toContain(
      "**events**",
    );
    const stack: PollSummaryResult = {
      ...summary,
      selection: { kind: "stack", anchor: 915, stackNumber: 1, stackSize: 1 },
    };
    expect(projectStackOverview(stack)).toMatchObject({ eventSubscriptions: kept });
    expect(formatStackOverview(projectStackOverview(stack))).toContain(line);
    const without = projectStackOverview({ ...stack, eventSubscriptions: undefined });
    expect(without).not.toHaveProperty("eventSubscriptions");
  });
});
