import { describe, expect, it } from "vitest";
import { queueRemovalAppliesToHead } from "./queue-removal-freshness.mts";

const removedAtUnix = 1_700_000_000;
// The queue removes a split stack's upper layers before building a queue commit (#984).
const commitless = { parentOids: null, headOid: "layer-head", removedAtUnix };

describe("queueRemovalAppliesToHead for a commitless stack-split removal", () => {
  it.each([
    "stack_out_of_order",
    "invalid_merge_commit",
    "stack_invalidated",
    "STACK_OUT_OF_ORDER",
  ])("applies %s to a head pushed before the removal", (reason) => {
    expect(
      queueRemovalAppliesToHead({ ...commitless, reason, headPushedAtUnix: removedAtUnix - 60 }),
    ).toBe(true);
  });

  it("applies to a head that arrived in the same second as the removal", () => {
    const input = { ...commitless, reason: "stack_out_of_order", headPushedAtUnix: removedAtUnix };
    expect(queueRemovalAppliesToHead(input)).toBe(true);
  });

  it("ends once a restack pushes a new head after the removal", () => {
    const pushed = { ...commitless, reason: "invalid_merge_commit" };
    expect(queueRemovalAppliesToHead({ ...pushed, headPushedAtUnix: removedAtUnix + 1 })).toBe(
      false,
    );
    expect(
      queueRemovalAppliesToHead({
        ...pushed,
        headPushedAtUnix: removedAtUnix - 60,
        headForcePushedAtUnix: removedAtUnix + 1,
      }),
    ).toBe(false);
  });

  it("stays stale when the head's arrival or the removal time is unknown", () => {
    const reason = "stack_out_of_order";
    expect(queueRemovalAppliesToHead({ ...commitless, reason })).toBe(false);
    expect(
      queueRemovalAppliesToHead({
        parentOids: [],
        headOid: "layer-head",
        reason,
        headPushedAtUnix: removedAtUnix - 60,
      }),
    ).toBe(false);
  });

  it.each(["failed_checks", "merge_conflict", "manual", null, undefined])(
    "keeps a commitless %s removal stale",
    (reason) => {
      expect(
        queueRemovalAppliesToHead({ ...commitless, reason, headPushedAtUnix: removedAtUnix - 60 }),
      ).toBe(false);
    },
  );
});
