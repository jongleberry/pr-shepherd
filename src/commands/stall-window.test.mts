import { describe, expect, it } from "vitest";
import { nextStallWindow } from "./stall-window.mts";

const HOUR = 3600;
const START = 1_700_000_000;
const stored = (lastSeenAt: number) => ({ fingerprint: "same", firstSeenAt: START, lastSeenAt });
const fresh = (now: number) => ({ fingerprint: "same", firstSeenAt: now, lastSeenAt: now });

describe("nextStallWindow", () => {
  it.each([
    ["a run at a normal interval", HOUR, 300],
    ["a wait that lasted until the stall deadline", HOUR, HOUR],
    ["the longest gap it allows", HOUR, 2 * HOUR],
    ["a safety-net wait under a short timeout", 60, 3000],
  ])("keeps the window after %s", (_name, timeout, gap) => {
    const now = START + 10 * HOUR;
    expect(nextStallWindow(stored(now - gap), "same", now, timeout)).toEqual({
      fingerprint: "same",
      firstSeenAt: START,
      lastSeenAt: now,
    });
  });

  it("starts a new window after a gap longer than any wait of one loop", () => {
    const now = START + 6 * HOUR;
    expect(nextStallWindow(stored(START), "same", now, HOUR)).toEqual(fresh(now));
    expect(nextStallWindow(stored(now - 2 * HOUR - 1), "same", now, HOUR)).toEqual(fresh(now));
  });

  it("starts a new window without state, on a new fingerprint, or when the clock went back", () => {
    expect(nextStallWindow(null, "same", START, HOUR)).toEqual(fresh(START));
    expect(nextStallWindow({ ...stored(START), fingerprint: "old" }, "same", START, HOUR)).toEqual(
      fresh(START),
    );
    expect(nextStallWindow(stored(START), "same", START - 1, HOUR)).toEqual(fresh(START - 1));
  });
});
