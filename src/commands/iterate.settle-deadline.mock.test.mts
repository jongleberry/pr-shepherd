import { describe, it, expect } from "vitest";
import {
  NOW,
  makeOpts,
  makeReport,
  mockRunCheck,
  registerIterateHooks,
} from "../../test-helpers/commands/iterate-test-support.mts";
import { runIterate } from "./iterate/index.mts";

registerIterateHooks();

describe("runIterate settle deadline", () => {
  it("reports a fresh head's settle deadline and clears it once the head has settled", async () => {
    const stallDeadlineSink: { settleDeadlineSeconds?: number } = {};
    const opts = makeOpts({ noAutoMarkReady: true, stallDeadlineSink });
    mockRunCheck.mockResolvedValueOnce(
      makeReport({ status: "PENDING", settleDeadlineUnix: NOW + 97 }),
    );
    expect((await runIterate(opts)).action).toBe("wait");
    expect(stallDeadlineSink.settleDeadlineSeconds).toBe(NOW + 97);

    mockRunCheck.mockResolvedValueOnce(makeReport({ status: "PENDING" }));
    await runIterate(opts);
    expect(stallDeadlineSink.settleDeadlineSeconds).toBeUndefined();
  });
});
