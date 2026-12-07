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

import {
  BadRequestError,
  NotLoggedInError,
  OutOfScopeError,
  UnauthorizedError,
  resolveSource,
  waitForEvents,
} from "hook-harness/client";
import { EXIT, ShepherdError } from "../exit-codes.mts";
import { githubFetch } from "../github/github-fetch.mts";
import { createHookHarnessTransport } from "./hook-harness.mts";

const relay = { kind: "relay", url: "https://r", token: "t" } as const;
const scope = (owner: string, repos: string[], pr: number): OwnerScope => ({
  owner,
  repos,
  filters: [{ pr: [pr] }],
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
const options = (call = 0) => vi.mocked(waitForEvents).mock.calls[call]![0];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(resolveSource).mockResolvedValue(relay);
  vi.mocked(waitForEvents).mockResolvedValue(done() as never);
});

describe("createHookHarnessTransport startup", () => {
  it.each([
    [new NotLoggedInError("not logged in"), "hook-harness login"],
    [new TypeError("plain http"), "plain http"],
  ])("turns %s into a config error", async (failure, text) => {
    vi.mocked(resolveSource).mockRejectedValue(failure);
    const error = await createHookHarnessTransport(0).catch((e: unknown) => e);
    expect((error as ShepherdError).exitCode).toBe(EXIT.CONFIG);
    expect((error as ShepherdError).message).toContain(text);
  });

  it("rethrows anything else", async () => {
    vi.mocked(resolveSource).mockRejectedValue(new Error("disk"));
    await expect(createHookHarnessTransport(0)).rejects.toThrow("disk");
  });
});

describe("poll", () => {
  it("waits on the union of owners, repos and filters without payloads or its own settle", async () => {
    const transport = await createHookHarnessTransport(5_000);
    expect(transport.intervalMs).toBe(0);
    const events = [{ id: "e", event: "push" }];
    vi.mocked(waitForEvents).mockResolvedValue(done({ events }) as never);
    const result = await transport.poll(
      [scope("a", ["a/x"], 1), scope("b", ["b/y", "a/x"], 1), scope("c", ["c/z"], 2)],
      30_000,
    );
    expect(result).toEqual({ events });
    expect(options()).toMatchObject({
      source: relay,
      owner: ["a", "b", "c"],
      repos: ["a/x", "b/y", "c/z"],
      filters: [{ pr: [1] }, { pr: [2] }],
      since: new Date(5_000),
      timeoutMs: 30_000,
      settleMs: 0,
      intervalMs: 15_000,
      payload: false,
    });
    expect(options()).not.toHaveProperty("after");
  });

  it("carries the cursor across polls and keeps since", async () => {
    const transport = await createHookHarnessTransport(5_000);
    await transport.poll([scope("a", [], 1)], 1);
    vi.mocked(waitForEvents).mockResolvedValue(done({ cursor: "c2" }) as never);
    await transport.poll([scope("a", [], 1)], 1);
    await transport.poll([scope("a", [], 1)], 1);
    expect(options(1)).toMatchObject({ after: "c1", since: new Date(5_000) });
    expect(options(1)).not.toHaveProperty("repos");
    expect(options(2)).toMatchObject({ after: "c2", since: new Date(5_000) });
    await transport.poll([{ owner: "a", repos: [], filters: [], targets: [] }], 1);
    expect(options(3)).not.toHaveProperty("filters");
    expect(() => transport.close()).not.toThrow();
  });

  it("maps a gap to unhealthy", async () => {
    const transport = await createHookHarnessTransport(0);
    vi.mocked(waitForEvents).mockResolvedValue(done({ gap: true }) as never);
    expect(await transport.poll([scope("a", [], 1)], 1)).toEqual({
      events: [],
      unhealthy: "relay reported a gap (cursor older than retention)",
    });
  });

  it("maps uncovered owners to reasons", async () => {
    const transport = await createHookHarnessTransport(0);
    vi.mocked(waitForEvents).mockResolvedValue(
      done({
        uncovered: [
          { owner: "a", error: new UnauthorizedError("no") },
          { owner: "b", error: new OutOfScopeError("scope", "b", undefined) },
        ],
      }) as never,
    );
    expect((await transport.poll([scope("a", [], 1), scope("b", [], 1)], 1)).uncovered).toEqual([
      { owner: "a", reason: "relay answered HTTP 401" },
      { owner: "b", reason: "relay answered HTTP 403" },
    ]);
  });

  it("stops the wait at the first transient error and reports it unhealthy", async () => {
    const transport = await createHookHarnessTransport(0);
    vi.mocked(waitForEvents).mockImplementation(async (opts) => {
      opts.onError?.(new TypeError("fetch failed"), "a");
      expect(opts.signal?.aborted).toBe(true);
      throw opts.signal?.reason;
    });
    expect(await transport.poll([scope("a", [], 1)], 1)).toEqual({
      events: [],
      unhealthy: "relay request failed (TypeError)",
    });
  });

  it("maps a throw at timeout and a bad request to unhealthy", async () => {
    const transport = await createHookHarnessTransport(0);
    vi.mocked(waitForEvents).mockRejectedValueOnce(new BadRequestError(400, "bad"));
    expect((await transport.poll([scope("a", [], 1)], 1)).unhealthy).toBe(
      "relay request failed (BadRequestError)",
    );
    vi.mocked(waitForEvents).mockRejectedValueOnce("odd");
    expect((await transport.poll([scope("a", [], 1)], 1)).unhealthy).toBe(
      "relay request failed (error)",
    );
  });

  it("fetches a relay through the proxy-aware client with a request bound", async () => {
    const transport = await createHookHarnessTransport(0);
    await transport.poll([scope("a", [], 1)], 1);
    await options().fetch!("https://r/events", { method: "GET" });
    expect(githubFetch).toHaveBeenCalledWith("https://r/events", { method: "GET" }, 10_000);
    await options().fetch!(new Request("https://r/other"));
    expect(githubFetch).toHaveBeenLastCalledWith("https://r/other", undefined, 10_000);
  });

  it("sends the filter hint to a relay but none to a serve", async () => {
    const relayTransport = await createHookHarnessTransport(0);
    await relayTransport.poll([scope("a", [], 1)], 1);
    expect(options(0).filters).toEqual([{ pr: [1] }]);
    vi.mocked(resolveSource).mockResolvedValue({ kind: "serve", url: "http://l", token: "" });
    const serveTransport = await createHookHarnessTransport(0);
    await serveTransport.poll([scope("a", [], 1)], 1);
    expect(options(1)).not.toHaveProperty("filters");
  });

  it("fetches a serve with the global fetch and no bound", async () => {
    vi.mocked(resolveSource).mockResolvedValue({ kind: "serve", url: "http://l", token: "" });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("x"));
    const transport = await createHookHarnessTransport(0);
    await transport.poll([scope("a", [], 1)], 1);
    await options().fetch!("http://l/events");
    expect(fetchSpy).toHaveBeenCalledWith("http://l/events", undefined);
    expect(githubFetch).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("close", () => {
  it("aborts an in-flight wait and swallows its rejection", async () => {
    const transport = await createHookHarnessTransport(0);
    vi.mocked(waitForEvents).mockImplementation(
      (opts) =>
        new Promise((_, reject) => {
          opts.signal?.addEventListener("abort", () => reject(opts.signal?.reason));
        }),
    );
    const pending = transport.poll([scope("a", [], 1)], 60_000);
    await vi.waitFor(() => expect(waitForEvents).toHaveBeenCalled());
    transport.close();
    expect(options().signal?.aborted).toBe(true);
    expect(await pending).toEqual({ events: [] });
  });
});
