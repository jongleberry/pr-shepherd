import { afterEach, describe, expect, it } from "vitest";
import {
  closeAll,
  type FakeChild,
  flush,
  LIMIT,
  NOT_ENABLED,
  NOT_FOUND,
  other,
  scope,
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
    const { children, notes, ready } = setup();
    ready([scope(widgets), scope(other)]);
    children[0]!.fail(message);
    await flush();
    await flush();
    expect(ready([scope(widgets), scope(other)])).toBe(false);
    expect(notes).toEqual([
      `events: gh event listen is unavailable (${message}); polling normally`,
    ]);
    expect(children[1]!.killed).toEqual(["SIGTERM"]);
    expect(ready([scope(widgets)])).toBe(false);
    expect(children).toHaveLength(2);
    expect(notes).toHaveLength(1);
  });

  it("ends a wait in progress when the source turns off", async () => {
    const { transport, children, ready } = setup();
    ready([scope(widgets)]);
    const polled = transport.poll([scope(widgets)], 5_000);
    children[0]!.fail(LIMIT);
    expect(await polled).toEqual({ events: [], unhealthy: LIMIT });
  });

  it("leaves only the owner on plain polling when gh cannot read the PR (404)", async () => {
    const { children, notes, ready } = setup();
    ready([scope(widgets), scope(other)]);
    children[1]!.fail(NOT_FOUND);
    await flush();
    await flush();
    expect(ready([scope(widgets), scope(other)])).toBe(false);
    expect(notes).toEqual([
      `events: gh cannot listen on other (${NOT_FOUND}); polling it normally`,
    ]);
    expect(children[0]!.killed).toEqual([]);
    children[0]!.attach();
    await flush();
    expect(ready([scope(widgets)])).toBe(true);
    expect(children).toHaveLength(2);
  });

  it("is off for the run when gh is not installed", async () => {
    const { children, notes, ready } = setup();
    ready([scope(widgets)]);
    children[0]!.emit("error", Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" }));
    expect(ready([scope(widgets)])).toBe(false);
    expect(notes).toEqual([
      "events: gh event listen is unavailable (gh is not installed); polling normally",
    ]);
  });

  it.each([
    ["a 5xx before it attaches", (child: FakeChild) => child.fail("HTTP 502: Bad Gateway")],
    [
      "an exit after it attached",
      (child: FakeChild) => {
        child.attach();
        child.fail("stream closed");
      },
    ],
  ])("treats %s as transient and starts a new listener next time", async (_name, act) => {
    const { transport, children, notes, ready } = setup();
    ready([scope(widgets)]);
    const polled = transport.poll([scope(widgets)], 5_000);
    act(children[0]!);
    expect((await polled).unhealthy).toMatch(/HTTP 502|stream closed/);
    expect(ready([scope(widgets)])).toBe(false);
    expect(children).toHaveLength(2);
    expect(notes).toEqual([]);
  });
});
