import { describe, expect, it } from "vitest";
import { isFirstRemovalOnBaseTip } from "./queue-removal-freshness.mts";

describe("isFirstRemovalOnBaseTip", () => {
  const onTip = { createdAtUnix: 200, parentOids: ["base-tip", "head"] };
  const input = {
    history: [onTip],
    incomplete: undefined,
    headSinceUnix: 100,
    baseTipOid: "base-tip",
    latestRemovalAtUnix: 200,
  };

  it("accepts the only removal of the head on this tip", () => {
    expect(isFirstRemovalOnBaseTip(input)).toBe(true);
  });

  it("ignores removals before the head arrived and removals on an older tip", () => {
    expect(
      isFirstRemovalOnBaseTip({
        ...input,
        history: [
          { createdAtUnix: 50, parentOids: ["base-tip", "head"] },
          { createdAtUnix: 150, parentOids: ["old-tip", "head"] },
          onTip,
        ],
      }),
    ).toBe(true);
  });

  it("counts an earlier removal on this tip or with unknown parents", () => {
    const earlier = { createdAtUnix: 150, parentOids: ["base-tip", "head"] };
    expect(isFirstRemovalOnBaseTip({ ...input, history: [earlier, onTip] })).toBe(false);
    expect(isFirstRemovalOnBaseTip({ ...input, history: [{ createdAtUnix: 150 }, onTip] })).toBe(
      false,
    );
    expect(
      isFirstRemovalOnBaseTip({
        ...input,
        history: [{ createdAtUnix: 150, parentOids: [] }, onTip],
      }),
    ).toBe(false);
  });

  it("answers false for unknown or inconsistent history", () => {
    expect(isFirstRemovalOnBaseTip({ ...input, history: undefined })).toBe(false);
    expect(isFirstRemovalOnBaseTip({ ...input, incomplete: true })).toBe(false);
    expect(isFirstRemovalOnBaseTip({ ...input, headSinceUnix: undefined })).toBe(false);
    expect(isFirstRemovalOnBaseTip({ ...input, history: [] })).toBe(false);
    expect(isFirstRemovalOnBaseTip({ ...input, latestRemovalAtUnix: 300 })).toBe(false);
  });
});
