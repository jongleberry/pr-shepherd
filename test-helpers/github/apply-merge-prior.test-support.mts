import type { RestMergeOptions, RestMergeResponse } from "../../src/github/rest-merge.mts";
import type { MergeRequestRecord } from "../../src/state/merge-request.mts";

/** Builders for one recorded merge request and the request that follows it. */
export const oldHead = "a".repeat(40);
export const newHead = "b".repeat(40);
const uuid = "630b9d5e-3f2a-4f7e-8b0c-2d5f9a8c1e42";
export const squash: RestMergeOptions = {
  requireSha: newHead,
  mergeAction: "direct_merge",
  mergeMethod: "squash",
};
const guard = (head: string) => ({
  number: 42,
  baseRefName: "main",
  prefix: [
    { pr: 101, headRefName: "lower", headRefOid: "c".repeat(40), baseRefName: "main" },
    { pr: 102, headRefName: "upper", headRefOid: head, baseRefName: "lower" },
  ],
});

export type Status = RestMergeResponse["status"] | "claimed";
export interface Shape {
  status: Status;
  uncertain: boolean;
  head: "same" | "older";
  options: "same" | "other-method";
  /** `old-guard`: the old request recorded a guard but no baseline; `new-guard`: only the new one has one. */
  stack: "none" | "baseline" | "old-guard" | "new-guard";
}

export function record(shape: Shape): MergeRequestRecord {
  const requireSha = shape.head === "same" ? newHead : oldHead;
  return {
    version: 1,
    options: {
      ...squash,
      requireSha,
      ...(shape.options === "other-method" && { mergeMethod: "merge" as const }),
      ...(shape.stack === "old-guard" && { expectedStack: guard(requireSha) }),
    },
    startedAtUnix: 1,
    claimId: "11111111-1111-4111-8111-111111111111",
    ...(shape.status !== "claimed" && {
      uuid,
      response: { status: shape.status, details: { uuid } } as RestMergeResponse,
    }),
    ...(shape.uncertain && { uncertain: true as const }),
    ...(shape.stack === "baseline" && { stackHeads: [{ pr: 101, headRefOid: "c".repeat(40) }] }),
  };
}
export const request = (shape: Shape): RestMergeOptions =>
  shape.stack === "new-guard" ? { ...squash, expectedStack: guard(newHead) } : squash;
