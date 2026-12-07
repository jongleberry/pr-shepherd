import { afterEach, describe, expect, it } from "vitest";
import { GH_EVENT_TYPES } from "./gh-output.mts";
import {
  closeAll,
  flush,
  gadgets,
  scope,
  setup,
  widgets,
} from "../../test-helpers/events/gh.test-support.mts";

afterEach(closeAll);

describe("createGhTransport", () => {
  it("starts one listener per watched PR and is ready once every one has attached", async () => {
    const { children, ready } = setup();
    expect(ready([scope(widgets, gadgets)])).toBe(false);
    expect(children.map((child) => child.args)).toEqual(
      [widgets, gadgets].map(({ repo, pr }) => [
        "event",
        "listen",
        "--resource",
        `https://github.com/${repo}/pull/${pr}`,
        "--event",
        GH_EVENT_TYPES.join(","),
        "--follow",
      ]),
    );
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
    children[0]!.attach();
    await flush();
    expect(await transport.poll([scope(widgets)], 10)).toEqual({ events: [] });
    const polled = transport.poll([scope(widgets)], 5_000);
    children[0]!.attach();
    expect((await polled).events).toEqual([
      expect.objectContaining({ event: "reconnect", repo: "acme/widgets", prs: [7] }),
    ]);
  });

  it("stops listening on a PR no longer watched, and on close", () => {
    const { transport, children, ready } = setup();
    ready([scope(widgets, gadgets)]);
    ready([scope(gadgets)]);
    expect(children[0]!.killed).toEqual(["SIGTERM"]);
    expect(children[1]!.killed).toEqual([]);
    transport.close();
    expect(children[1]!.killed).toEqual(["SIGTERM"]);
  });

  it("ignores output from a listener it already stopped", async () => {
    const { transport, children, ready } = setup();
    ready([scope(widgets)]);
    ready([scope(gadgets)]);
    children[0]!.stdout.write(`${JSON.stringify({ id: "late" })}\n`);
    children[0]!.emit("exit", 1);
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
