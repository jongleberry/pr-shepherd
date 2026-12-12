import { describe, expect, it } from "vitest";
import {
  makeReport,
  registerIterateHooks,
} from "../../../test-helpers/commands/iterate-test-support.mts";
import { buildIterateBase } from "./base.mts";
import { buildWaitLog } from "./helpers.mts";

registerIterateHooks();

// Issue 970: outside a clean ready state the ready-delay helper still reports the full delay, which
// showed as a countdown that was not counting.
describe("ready-delay countdown in the iterate base", () => {
  it("reports no countdown while the PR is not in a clean ready state", () => {
    const base = buildIterateBase(makeReport(), {
      isReady: false,
      shouldCancel: false,
      remainingSeconds: 600,
    });

    expect(base.remainingSeconds).toBe(0);
    expect(buildWaitLog(base)).not.toContain("600");
  });

  it("reports the countdown while it runs", () => {
    const base = buildIterateBase(makeReport(), {
      isReady: true,
      shouldCancel: false,
      remainingSeconds: 120,
    });

    expect(base.remainingSeconds).toBe(120);
  });
});
