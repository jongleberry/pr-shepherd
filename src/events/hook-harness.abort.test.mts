import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OwnerScope } from "./types.mts";

vi.mock("hook-harness/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("hook-harness/client")>()),
  resolveSource: vi.fn(),
  waitForEvents: vi.fn(),
}));
vi.mock("../github/github-fetch.mts", () => ({ githubFetch: vi.fn() }));

import * as client from "hook-harness/client";
import { githubFetch } from "../github/github-fetch.mts";
import { createHookHarnessTransport } from "./hook-harness.mts";

const { resolveSource, waitForEvents } = vi.mocked(client);
const scope = (owner: string): OwnerScope => ({ owner, repos: [], filters: [], targets: [] });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(async () => {
  vi.clearAllMocks();
  resolveSource.mockResolvedValue({ kind: "relay", url: "https://r", token: "t" });
  const actual = await vi.importActual<typeof client>("hook-harness/client");
  waitForEvents.mockImplementation(actual.waitForEvents);
});

describe("aborting a wait", () => {
  it("aborts the call's signal at the first transient error and reports it unhealthy", async () => {
    let signal: AbortSignal | undefined;
    waitForEvents.mockImplementation(async (opts) => {
      signal = opts.signal;
      opts.onError?.(new TypeError("fetch failed"), "a");
      throw opts.signal?.reason;
    });
    const transport = await createHookHarnessTransport(0);
    expect(await transport.poll([scope("a")], 1)).toEqual({
      events: [],
      unhealthy: "relay request failed (TypeError)",
    });
    expect(signal?.aborted).toBe(true);
  });

  it.each([401, 403])(
    "reports an owner refused with %i after one request round",
    async (status) => {
      vi.mocked(githubFetch).mockImplementation(async (input) =>
        new URL(String(input)).searchParams.get("owner") === "b"
          ? json({ error: "refused" }, status)
          : json({ events: [], cursor: "1", gap: false }),
      );
      const transport = await createHookHarnessTransport(0);
      const started = Date.now();
      const result = await transport.poll([scope("a"), scope("b")], 60_000);
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(result).toEqual({
        events: [],
        uncovered: [{ owner: "b", reason: `relay answered HTTP ${status}` }],
      });
    },
  );
});
