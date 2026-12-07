import { afterEach, describe, expect, it, vi } from "vitest";
import {
  closeAll,
  type FakeChild,
  flush,
  LIMIT,
  NOT_ENABLED,
  NOT_FOUND,
  other,
  resourceOf,
  scope,
  settled,
  setup,
  widgets,
} from "../../test-helpers/events/gh.test-support.mts";

afterEach(closeAll);

describe("createGhTransport failures", () => {
  it.each([
    ["subscriptions not enabled (403)", NOT_ENABLED],
    ["the subscription limit (422)", LIMIT],
    ["no gh login", "To get started with GitHub CLI, please run:  gh auth login"],
  ])("turns itself off for the run on %s, stopping every listener", async (_name, message) => {
    const { children, deleted, notes, ready } = setup({
      createFails: { [resourceOf(widgets)]: message },
    });
    ready([scope(other)]);
    await settled();
    ready([scope(widgets), scope(other)]);
    await settled();
    expect(ready([scope(widgets), scope(other)])).toBe(false);
    expect(notes).toEqual([
      `events: gh event listen is unavailable (${message}); polling normally`,
    ]);
    expect(children[0]!.killed).toEqual(["SIGTERM"]);
    expect(ready([scope(widgets)])).toBe(false);
    expect(children).toHaveLength(1);
    expect(notes).toHaveLength(1);
    await settled();
    expect(deleted).toEqual([]);
  });

  it("ends a wait in progress when the source turns off", async () => {
    const { transport, children, ready } = setup();
    ready([scope(widgets)]);
    await settled();
    const polled = transport.poll([scope(widgets)], 5_000);
    children[0]!.fail(LIMIT);
    expect(await polled).toEqual({ events: [], unhealthy: LIMIT });
  });

  it("leaves only the owner on plain polling when gh cannot read the PR (404)", async () => {
    const { children, notes, ready } = setup({ createFails: { [resourceOf(other)]: NOT_FOUND } });
    ready([scope(widgets), scope(other)]);
    await settled();
    expect(ready([scope(widgets), scope(other)])).toBe(false);
    expect(notes).toEqual([
      `events: gh cannot listen on other (${NOT_FOUND}); polling it normally`,
    ]);
    expect(children[0]!.killed).toEqual([]);
    children[0]!.attach();
    await flush();
    expect(ready([scope(widgets)])).toBe(true);
    expect(children).toHaveLength(1);
  });

  it("reads a listener's 404 that reaches stderr after exit, and leaves only that owner", async () => {
    const { children, notes, ready } = setup();
    ready([scope(widgets), scope(other)]);
    await settled();
    children[1]!.fail(NOT_FOUND);
    await settled();
    expect(ready([scope(widgets), scope(other)])).toBe(false);
    expect(notes).toEqual([
      `events: gh cannot listen on other (${NOT_FOUND}); polling it normally`,
    ]);
    expect(children[0]!.killed).toEqual([]);
  });

  it("is off for the run when gh is not installed", async () => {
    const { notes, ready } = setup({ missing: true });
    ready([scope(widgets)]);
    await settled();
    expect(ready([scope(widgets)])).toBe(false);
    expect(notes).toEqual([
      "events: gh event listen is unavailable (gh is not installed); polling normally",
    ]);
  });

  it.each([
    ["a 5xx before it attaches", (child: FakeChild) => child.fail("HTTP 502: Bad Gateway")],
    ["a rate limit before it attaches", (child: FakeChild) => child.fail("HTTP 429: Too Many")],
    ["a timeout before it attaches", (child: FakeChild) => child.fail("HTTP 408: Timeout")],
    [
      "an exit after it attached",
      (child: FakeChild) => {
        child.attach();
        child.fail("stream closed");
      },
    ],
  ])("treats %s as transient and starts a new listener next time", async (_name, act) => {
    const { transport, children, deleted, notes, ready } = setup();
    ready([scope(widgets)]);
    await settled();
    const polled = transport.poll([scope(widgets)], 5_000);
    act(children[0]!);
    expect((await polled).unhealthy).toMatch(/HTTP (502|429|408)|stream closed/);
    expect(ready([scope(widgets)])).toBe(false);
    await settled();
    expect(children).toHaveLength(2);
    expect(deleted).toEqual([]);
    expect(notes).toEqual([]);
  });

  it("treats a gh list that never finishes as transient, not an account-wide failure", async () => {
    vi.useFakeTimers();
    try {
      const { transport, children, notes, ready } = setup({ holdList: true });
      ready([scope(widgets)]);
      await vi.advanceTimersByTimeAsync(60_000);
      const polled = transport.poll([scope(widgets)], 5_000);
      await vi.advanceTimersByTimeAsync(5_000);
      expect((await polled).unhealthy).toMatch(/did not finish/);
      expect(notes).toEqual([]);
      expect(ready([scope(widgets)])).toBe(false);
      expect(children).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
