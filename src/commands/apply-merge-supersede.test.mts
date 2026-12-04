import { describe, expect, it } from "vitest";
import { input } from "../../test-helpers/github/merge-boundary-support.mts";
import { mergeHead, mergeUuid } from "../../test-helpers/github/merge-wire.mts";
import type { MergeRequestRecord } from "../state/merge-request.mts";
import { supersedesUnreadableDefault } from "./apply-merge-supersede.mts";

const retry = {
  requireSha: mergeHead,
  mergeAction: "direct_merge",
  mergeMethod: "squash",
} as const;
const unreadable: MergeRequestRecord = {
  version: 1,
  options: { requireSha: mergeHead, mergeAction: "default" },
  startedAtUnix: 1,
  uuid: mergeUuid,
  statusUnreadable: true,
};

describe("supersedesUnreadableDefault", () => {
  it("qualifies the named same-head direct_merge retry of an unreadable default request", () => {
    expect(supersedesUnreadableDefault(unreadable, retry)).toBe(true);
  });

  it("does not qualify a readable request, another head, a method-less retry, or no request", () => {
    const readable = { ...unreadable, statusUnreadable: undefined };
    expect(supersedesUnreadableDefault(readable, retry)).toBe(false);
    const otherHead = { ...retry, requireSha: "c".repeat(40) };
    expect(supersedesUnreadableDefault(unreadable, otherHead)).toBe(false);
    expect(supersedesUnreadableDefault(unreadable, { ...retry, mergeMethod: undefined })).toBe(
      false,
    );
    expect(supersedesUnreadableDefault(null, input)).toBe(false);
  });

  it("does not qualify a request whose synchronous fallback was sent", () => {
    expect(supersedesUnreadableDefault({ ...unreadable, syncMergeSent: true }, retry)).toBe(false);
  });

  it("preserves a request with detected native-stack membership", () => {
    expect(
      supersedesUnreadableDefault(
        { ...unreadable, stackHeads: [{ pr: 1, headRefOid: mergeHead }] },
        retry,
      ),
    ).toBe(false);
  });

  it("preserves a legacy request with an explicit stack guard", () => {
    expect(
      supersedesUnreadableDefault(
        {
          ...unreadable,
          options: {
            ...unreadable.options,
            expectedStack: {
              number: 1,
              baseRefName: "main",
              prefix: [{ pr: 1, headRefName: "topic", headRefOid: mergeHead, baseRefName: "main" }],
            },
          },
        },
        retry,
      ),
    ).toBe(false);
  });
});
