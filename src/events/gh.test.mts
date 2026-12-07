import { afterEach, describe, expect, it } from "vitest";
import { GH_EVENT_TYPES } from "./gh-output.mts";
import {
  closeAll,
  flush,
  gadgets,
  scope,
  settled,
  setup,
  widgets,
} from "../../test-helpers/events/gh.test-support.mts";

afterEach(closeAll);

describe("createGhTransport", () => {
  it("subscribes and listens per watched PR, and is ready once every listener has attached", async () => {
    const { children, created, ready } = setup();
    expect(ready([scope(widgets, gadgets)])).toBe(false);
    await settled();
    expect(created).toEqual(["sub_7", "sub_8"]);
    expect(children.map((child) => child.args)).toEqual([
      ["event", "listen", "--subscription", "sub_7", "--follow"],
      ["event", "listen", "--subscription", "sub_8", "--follow"],
    ]);
    children[0]!.attach();
    await flush();
    expect(ready([scope(widgets, gadgets)])).toBe(false);
    children[1]!.attach();
    await flush();
    expect(ready([scope(widgets, gadgets)])).toBe(true);
    expect(children).toHaveLength(2);
  });

  it("turns each stdout line into a wake for its PR, keyed by the CloudEvent id", async () => {
    const { transport, children, ready } = setup();
    ready([scope(widgets, gadgets)]);
    await settled();
    const polled = transport.poll([scope(widgets, gadgets)], 5_000);
    children[1]!.stdout.write(
      `${JSON.stringify({ id: "e1", type: GH_EVENT_TYPES[4], data: { conclusion: "success" } })}\n`,
    );
    expect((await polled).events).toEqual([
      {
        id: "gh:e1",
        event: GH_EVENT_TYPES[4],
        action: null,
        repo: "acme/gadgets",
        prs: [8],
        headSha: null,
        headRef: null,
        baseRef: null,
      },
    ]);
  });

  it("does not wake on the first attach, but wakes on each reconnect", async () => {
    const { transport, children, ready } = setup();
    ready([scope(widgets)]);
    await settled();
    children[0]!.attach();
    await flush();
    expect(await transport.poll([scope(widgets)], 10)).toEqual({ events: [] });
    const polled = transport.poll([scope(widgets)], 5_000);
    children[0]!.attach();
    expect((await polled).events).toEqual([
      expect.objectContaining({ event: "reconnect", repo: "acme/widgets", prs: [7] }),
    ]);
  });

  it("stops a PR no longer watched, and every PR on close, deleting the subscriptions it made", async () => {
    const { transport, children, deleted, ready } = setup();
    ready([scope(widgets, gadgets)]);
    await settled();
    ready([scope(gadgets)]);
    expect(children[0]!.killed).toEqual(["SIGTERM"]);
    expect(children[1]!.killed).toEqual([]);
    transport.close();
    expect(children[1]!.killed).toEqual(["SIGTERM"]);
    await settled();
    expect(deleted).toEqual(["sub_7", "sub_8"]);
  });

  it("creates no subscription for a PR dropped while it was still listing", async () => {
    const { children, created, deleted, ready } = setup();
    ready([scope(widgets)]);
    ready([scope(gadgets)]);
    await settled();
    expect(children.map((child) => child.args[3])).toEqual(["sub_8"]);
    expect(created).toEqual(["sub_8"]);
    expect(deleted).toEqual([]);
  });

  it("ends a list still in flight on close, and creates nothing after", async () => {
    const { transport, created, pending, ready } = setup({ holdList: true });
    ready([scope(widgets)]);
    transport.close();
    expect(pending[0]!.killed).toEqual(["SIGTERM"]);
    pending[0]!.succeed("[]");
    await settled();
    expect(created).toEqual([]);
  });

  it("keeps at most 100 events for a wait to drain", async () => {
    const { transport, children, ready } = setup();
    ready([scope(widgets)]);
    await settled();
    for (let n = 0; n < 150; n += 1) children[0]!.stdout.write(`${JSON.stringify({ id: n })}\n`);
    expect((await transport.poll([scope(widgets)], 10)).events).toHaveLength(100);
  });

  it("ignores output from a listener it already stopped", async () => {
    const { transport, children, ready } = setup();
    ready([scope(widgets)]);
    await settled();
    ready([scope(gadgets)]);
    children[0]!.stdout.write(`${JSON.stringify({ id: "late" })}\n`);
    children[0]!.emit("close", 1);
    expect(await transport.poll([scope(gadgets)], 10)).toEqual({ events: [] });
  });

  it("hooks exit and signals while open, so no listener outlives the run, and unhooks on close", () => {
    const counts = (): number[] =>
      (["exit", "SIGINT", "SIGTERM", "SIGHUP"] as const).map((name) => process.listenerCount(name));
    const before = counts();
    const { transport } = setup();
    expect(counts()).toEqual(before.map((count) => count + 1));
    transport.close();
    expect(counts()).toEqual(before);
  });
});
