import { describe, expect, it } from "vitest";
import notices from "../classify/standard/__fixtures__/notices.json" with { type: "json" };
import mixed from "../classify/standard/__fixtures__/mixed.json" with { type: "json" };
import type { ClassifyItem } from "../classify/types.mts";
import type { ClassifiedCheck } from "../types.mts";
import { reviewLimitedNames, setAsideReviewLimited } from "./review-limited.mts";

const body = (name: string): string => {
  const found = [...notices, ...mixed].find((fixture) => fixture.name === name);
  if (!found) throw new Error(`missing fixture ${name}`);
  return found.body;
};
const comment = (text: string, overrides: Partial<ClassifyItem> = {}) =>
  ({
    kind: "pr-comment",
    id: "IC_1",
    author: "coderabbitai",
    authorType: "Bot",
    body: text,
    ...overrides,
  }) as ClassifyItem;
const queued = (overrides: Partial<ClassifiedCheck> = {}): ClassifiedCheck => ({
  name: "CodeRabbit",
  status: "QUEUED",
  conclusion: null,
  event: null,
  runId: null,
  detailsUrl: "",
  category: "in_progress",
  ...overrides,
});
const LIMIT = comment(body("coderabbit-rate-limit"));

function setAside(
  check: ClassifiedCheck,
  comments: ClassifyItem[] = [LIMIT],
  required: string[] | undefined = ["test"],
): string[] {
  return reviewLimitedNames(
    setAsideReviewLimited(
      [check],
      () => required,
      () => comments,
    ),
  );
}

describe("setAsideReviewLimited", () => {
  it.each([
    "coderabbit-rate-limit",
    "coderabbit-rate-limit-exceeded-hourly",
    "coderabbit-quota-with-walkthrough",
  ])("sets aside a queued optional CodeRabbit check under the %s notice", (name) => {
    const [check] = setAsideReviewLimited(
      [queued()],
      () => ["test"],
      () => [comment(body(name))],
    );
    expect(check).toMatchObject({ category: "ignored", reviewLimited: true });
  });

  it("waits when the check is required", () => {
    expect(setAside(queued(), [LIMIT], ["test", "CodeRabbit"])).toEqual([]);
  });

  it("waits when the required checks are not fully known", () => {
    const checks = [queued()];
    expect(
      setAsideReviewLimited(
        checks,
        () => undefined,
        () => [LIMIT],
      ),
    ).toBe(checks);
  });

  it("waits while a review is in progress, whichever comment says so", () => {
    const progress = comment(body("coderabbit-review-progress"));
    expect(setAside(queued(), [progress])).toEqual([]);
    expect(setAside(queued(), [LIMIT, progress])).toEqual([]);
    expect(setAside(queued(), [progress, LIMIT])).toEqual([]);
  });

  it("waits once the check started", () => {
    expect(setAside(queued({ status: "IN_PROGRESS" }))).toEqual([]);
  });

  it("waits without a current limit notice from CodeRabbit itself", () => {
    expect(setAside(queued(), [])).toEqual([]);
    expect(setAside(queued(), [comment(body("coderabbit-walkthrough-empty"))])).toEqual([]);
    expect(setAside(queued(), [comment(body("coderabbit-draft"))])).toEqual([]);
    expect(setAside(queued(), [comment(LIMIT.body, { author: "someone" })])).toEqual([]);
    expect(setAside(queued(), [comment(LIMIT.body, { authorType: "User" })])).toEqual([]);
  });

  it("leaves other checks, Actions jobs, and merge-group checks alone", () => {
    expect(setAside(queued({ name: "test" }))).toEqual([]);
    expect(setAside(queued({ runId: "7" }))).toEqual([]);
    expect(setAside(queued({ scope: "merge_group" }))).toEqual([]);
  });
});
