import { describe, expect, it } from "vitest";
import type { MergeRequestRecord } from "../state/merge-request.mts";
import {
  decidePriorRequest,
  type PriorDecision,
  type PriorFacts,
} from "./apply-merge-prior-rule.mts";
import {
  newHead,
  record,
  request,
  squash,
  type Shape,
} from "../../test-helpers/github/apply-merge-prior.test-support.mts";

describe("decidePriorRequest", () => {
  // Each row is a case a bug report or a fail-closed rule named.
  it.each<[string, Shape, Partial<PriorFacts>, PriorDecision["kind"]]>([
    [
      "a failed request gives way to new options",
      { status: "failed", uncertain: false, head: "older", options: "same", stack: "none" },
      {},
      "replace",
    ],
    [
      "a failed request with the same options replays its outcome",
      { status: "failed", uncertain: false, head: "same", options: "same", stack: "none" },
      {},
      "existing",
    ],
    [
      "an enqueue for an older head left the queue with the head (#879)",
      { status: "enqueued", uncertain: false, head: "older", options: "same", stack: "baseline" },
      {},
      "replace",
    ],
    [
      "an acknowledged queue removal retires a same-head enqueue (#879)",
      { status: "enqueued", uncertain: false, head: "same", options: "same", stack: "none" },
      { removalAcknowledged: true },
      "replace",
    ],
    [
      "an unacknowledged same-head enqueue is reported as recorded",
      { status: "enqueued", uncertain: false, head: "same", options: "same", stack: "none" },
      {},
      "existing",
    ],
    [
      "an unreadable older-head standalone request is superseded once standalone (#956)",
      { status: "pending", uncertain: false, head: "older", options: "same", stack: "none" },
      { staleStatus: "unreadable" },
      "supersede",
    ],
    [
      "an unreadable older-head stack request with every lower layer merged (#983)",
      { status: "pending", uncertain: false, head: "older", options: "same", stack: "baseline" },
      { staleStatus: "unreadable", lowerLayersMerged: true },
      "supersede",
    ],
    [
      "an unreadable older-head stack request with an open lower layer",
      { status: "pending", uncertain: false, head: "older", options: "same", stack: "baseline" },
      { staleStatus: "unreadable", lowerLayersMerged: false },
      "refuse-stale",
    ],
    [
      "an older-head request GitHub still reports pending",
      { status: "pending", uncertain: false, head: "older", options: "same", stack: "none" },
      { staleStatus: "pending" },
      "refuse-stale",
    ],
    [
      "a same-head pending request resumes",
      { status: "pending", uncertain: false, head: "same", options: "same", stack: "baseline" },
      {},
      "existing",
    ],
    [
      "an uncertain failed request is never replaced",
      { status: "failed", uncertain: true, head: "older", options: "same", stack: "none" },
      {},
      "refuse-options",
    ],
    [
      "a claim with no response and other options blocks",
      { status: "claimed", uncertain: false, head: "older", options: "same", stack: "none" },
      {},
      "refuse-options",
    ],
  ])("%s", (_name, shape, facts, kind) => {
    const decision = decidePriorRequest(record(shape), request(shape), {
      removalAcknowledged: false,
      ...facts,
    });
    expect(decision.kind).toBe(kind);
  });

  it("supersedes an unreadable default request with its named direct_merge retry", () => {
    const old: MergeRequestRecord = {
      ...record({
        status: "pending",
        uncertain: false,
        head: "same",
        options: "same",
        stack: "none",
      }),
      options: { requireSha: newHead, mergeAction: "default" },
      statusUnreadable: true,
    };
    expect(decidePriorRequest(old, squash, { removalAcknowledged: false })).toEqual({
      kind: "supersede",
      confirmBy: "membership",
    });
  });

  it("decides nothing without a record", () => {
    expect(decidePriorRequest(null, squash, { removalAcknowledged: false })).toEqual({
      kind: "none",
    });
  });
});
