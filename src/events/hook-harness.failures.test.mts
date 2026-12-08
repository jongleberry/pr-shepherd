import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OwnerScope } from "./types.mts";

vi.mock("hook-harness/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("hook-harness/client")>()),
  resolveSource: vi.fn(),
  waitForEvents: vi.fn(),
}));
vi.mock("../github/github-fetch.mts", () => ({
  githubFetch: vi.fn(async () => new Response("x")),
}));

import { AuthError, RelayError, resolveSource, waitForEvents } from "hook-harness/client";
import { createHookHarnessTransport } from "./hook-harness.mts";

const relay = { kind: "relay", url: "https://r", token: "t" } as const;
const scope = (owner: string): OwnerScope => ({
  owner,
  repos: [],
  filters: [{ pr: [1] }],
  targets: [],
});
const done = (extra: object = {}) => ({
  events: [],
  cursor: "c1",
  gap: false,
  timedOut: true,
  uncovered: [],
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(resolveSource).mockResolvedValue(relay);
  vi.mocked(waitForEvents).mockResolvedValue(done() as never);
});

describe("failure notes name the source and its status", () => {
  it("names the relay and the status of a relay 5xx", async () => {
    const transport = await createHookHarnessTransport(0);
    vi.mocked(waitForEvents).mockRejectedValueOnce(new RelayError(503));
    expect((await transport.poll([scope("a")], 1)).unhealthy).toBe(
      "relay request failed (RelayError, HTTP 503)",
    );
  });

  describe("a serve source", () => {
    const serve = { kind: "serve", url: "http://l", token: "" } as const;

    it.each([401, 403])("reports an auth refusal as the serve's own HTTP %i", async (status) => {
      vi.mocked(resolveSource).mockResolvedValue(serve);
      const transport = await createHookHarnessTransport(0);
      vi.mocked(waitForEvents).mockResolvedValue(
        done({
          uncovered: [
            { owner: "a", error: new AuthError(`serve rejected the token (HTTP ${status})`) },
          ],
        }) as never,
      );
      expect((await transport.poll([scope("a")], 1)).uncovered).toEqual([
        { owner: "a", reason: `serve answered HTTP ${status}` },
      ]);
    });

    it("does not guess a status for an auth error that names none", async () => {
      vi.mocked(resolveSource).mockResolvedValue(serve);
      const transport = await createHookHarnessTransport(0);
      vi.mocked(waitForEvents).mockResolvedValue(
        done({ uncovered: [{ owner: "a", error: new AuthError("nope") }] }) as never,
      );
      expect((await transport.poll([scope("a")], 1)).uncovered).toEqual([
        { owner: "a", reason: "serve refused the token" },
      ]);
    });

    it("names the serve on a gap and on a failed request", async () => {
      vi.mocked(resolveSource).mockResolvedValue(serve);
      const transport = await createHookHarnessTransport(0);
      vi.mocked(waitForEvents).mockResolvedValueOnce(done({ gap: true }) as never);
      expect((await transport.poll([scope("a")], 1)).unhealthy).toBe(
        "serve reported a gap (cursor older than retention)",
      );
      vi.mocked(waitForEvents).mockRejectedValueOnce(new Error("serve returned HTTP 502"));
      expect((await transport.poll([scope("a")], 1)).unhealthy).toBe(
        "serve request failed (Error)",
      );
    });
  });
});
