import { describe, expect, it } from "vitest";
import { decidePriorRequest } from "./apply-merge-prior-rule.mts";
import { isReplaceableRequest } from "../state/merge-request-replaceable.mts";
import type { StaleStatus } from "./apply-merge-stale.mts";
import { sameMergeOptions } from "./apply-merge-options.mts";
import {
  record,
  request,
  type Status,
} from "../../test-helpers/github/apply-merge-prior.test-support.mts";

describe("decidePriorRequest over every combination", () => {
  // Invariants over every combination, so a change for one case cannot quietly open another.
  const statuses: Status[] = ["pending", "enqueued", "failed", "merged", "claimed"];
  const staleStatuses: Array<StaleStatus | undefined> = [
    undefined,
    "pending",
    "mismatch",
    "unrecorded",
    "unreadable",
  ];
  const cases = statuses.flatMap((status) =>
    [false, true].flatMap((uncertain) =>
      (["same", "older"] as const).flatMap((head) =>
        (["same", "other-method"] as const).flatMap((options) =>
          (["none", "baseline", "old-guard", "new-guard"] as const).flatMap((stack) =>
            staleStatuses.flatMap((staleStatus) =>
              [false, true].flatMap((removalAcknowledged) =>
                [false, true].map((lowerLayersMerged) => ({
                  shape: { status, uncertain, head, options, stack },
                  facts: {
                    ...(staleStatus && { staleStatus }),
                    removalAcknowledged,
                    lowerLayersMerged,
                  },
                })),
              ),
            ),
          ),
        ),
      ),
    ),
  );

  it.each(cases.map((c) => [JSON.stringify(c), c] as const))("holds for %s", (_name, c) => {
    const old = record(c.shape);
    const options = request(c.shape);
    const decision = decidePriorRequest(old, options, c.facts);
    const { staleStatus } = c.facts;
    // A status that is still pending, mismatched, or unrecorded always keeps the old request.
    if (staleStatus && staleStatus !== "unreadable") expect(decision.kind).toBe("refuse-stale");
    // Only a definite failure or an enqueue that can no longer land is replaced, never one whose
    // outcome is uncertain.
    if (decision.kind === "replace") {
      expect(old.uncertain).toBeUndefined();
      expect(["failed", "enqueued"]).toContain(old.response?.status);
      // The locked claim accepts every replacement the rule decides on.
      expect(isReplaceableRequest(old, options.requireSha, c.facts.removalAcknowledged)).toBe(true);
    }
    if (decision.kind === "supersede") {
      expect(staleStatus).toBe("unreadable");
      // A stack request is superseded only on proof that every lower layer merged; membership
      // alone never retires one.
      // From the shape, not the production predicate, so a shared bug cannot cancel out.
      if (c.shape.stack !== "none") {
        expect(decision.confirmBy).toBe("validation");
        expect(c.facts.lowerLayersMerged).toBe(true);
      } else expect(decision.confirmBy).toBe("membership");
    }
    // The same request on record is resumed or replayed, never refused.
    if (!staleStatus && sameMergeOptions(old.options, options))
      expect(["existing", "replace"]).toContain(decision.kind);
  });
});
