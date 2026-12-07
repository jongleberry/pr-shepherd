import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../config/load.mts", () => ({
  loadConfig: () => ({
    events: {
      source: "gh",
      "fallback-interval-seconds": 300,
      "gh-fallback-interval-seconds": 120,
    },
  }),
}));
vi.mock("../log/log-file.mts", () => ({ appendEntry: vi.fn() }));

import { appendEntry } from "../log/log-file.mts";
import { withPollEvents } from "./poll-events.mts";

const target = { repo: "acme/widgets", pr: 7 };
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("withPollEvents with the gh source", () => {
  // The test setup's `gh` fails to start, as on a machine without `gh`.
  it("never fails the poll when gh is unavailable: it notes why and polls plainly", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await withPollEvents(true, async (events) => {
      expect(events!.engaged([target])).toBe(false);
      for (let turn = 0; turn < 5; turn += 1) await flush();
      expect(events!.engaged([target])).toBe(false);
    });
    expect(appendEntry).toHaveBeenCalledWith(
      "- events: gh event listen is unavailable (gh is not installed); polling normally\n",
    );
  });
});
