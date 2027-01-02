import { describe, it, expect } from "vitest";
import {
  mockReadStallState,
  mockWriteStallState,
  makeOpts30mStall,
} from "../../test-helpers/commands/iterate-stall.test-support.mts";
import type { StallState } from "../../test-helpers/commands/iterate-stall.test-support.mts";
import {
  registerIterateHooks,
  NOW,
  makeReport,
  mockRunCheck,
} from "../../test-helpers/commands/iterate-test-support.mts";
import { runIterate } from "./iterate/index.mts";

registerIterateHooks();

const SIX_HOURS = 6 * 3600;

/** Stores an unchanged window that started six hours ago and was last seen at `lastSeenAt`. */
async function storeUnchangedWindow(lastSeenAt: number): Promise<string> {
  mockRunCheck.mockResolvedValue(makeReport());
  mockReadStallState.mockResolvedValue({ ok: true, state: null });
  await runIterate(makeOpts30mStall());
  const { fingerprint } = mockWriteStallState.mock.calls[0]![1] as StallState;
  mockWriteStallState.mockClear();
  mockReadStallState.mockResolvedValue({
    ok: true,
    state: { fingerprint, firstSeenAt: NOW - SIX_HOURS, lastSeenAt },
  });
  return fingerprint;
}

describe("runIterate — stall window across a polling gap (issue 1048)", () => {
  it("starts a fresh window on the first run after six hours without one", async () => {
    const fingerprint = await storeUnchangedWindow(NOW - SIX_HOURS);

    const result = await runIterate(makeOpts30mStall());

    expect(result.action).toBe("wait");
    expect(mockWriteStallState.mock.calls.map((call) => call[1])).toEqual([
      { fingerprint, firstSeenAt: NOW, lastSeenAt: NOW },
    ]);
  });

  it("still escalates when runs kept coming, and records the escalating run", async () => {
    const fingerprint = await storeUnchangedWindow(NOW - 300);

    const result = await runIterate(makeOpts30mStall());

    expect(result.action).toBe("escalate");
    expect(mockWriteStallState.mock.calls.map((call) => call[1])).toEqual([
      { fingerprint, firstSeenAt: NOW - SIX_HOURS, lastSeenAt: NOW },
    ]);
  });
});
