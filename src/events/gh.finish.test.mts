import { afterEach, describe, expect, it, vi } from "vitest";
import { GH_EVENT_TYPES } from "./gh-output.mts";
import {
  closeAll,
  gadgets,
  scope,
  settled,
  setup,
  subscriptionFor,
  widgets,
  NOT_ENABLED,
  resourceOf,
} from "../../test-helpers/events/gh.test-support.mts";

afterEach(() => {
  vi.useRealTimers();
  closeAll();
});

describe("gh transport finish", () => {
  it("deletes the subscription a listener used, detached, once the PR is merged or closed", async () => {
    const { transport, deleted, detached, ready } = setup();
    ready([scope(widgets)]);
    await settled();
    expect(transport.kept!()).toEqual([{ repo: "acme/widgets", pr: 7, id: "sub_7" }]);
    transport.finish!([widgets]);
    expect(deleted).toEqual(["sub_7"]);
    expect(detached).toEqual(["sub_7"]);
    expect(transport.kept!()).toEqual([]);
  });

  it("still deletes it after the listener was released because the PR left the poll", async () => {
    const { transport, deleted, ready } = setup();
    ready([scope(widgets, gadgets)]);
    await settled();
    ready([scope(gadgets)]);
    expect(deleted).toEqual([]);
    expect(transport.kept!().map((kept) => kept.id)).toEqual(["sub_7", "sub_8"]);
    transport.finish!([widgets]);
    expect(deleted).toEqual(["sub_7"]);
  });

  it("acts once per PR even when finish is passed it every tick", async () => {
    const { transport, deleted, ready } = setup();
    ready([scope(widgets)]);
    await settled();
    transport.finish!([widgets]);
    transport.finish!([widgets]);
    expect(deleted).toEqual(["sub_7"]);
  });

  it("lists and deletes every subscription on the PR when no listener ever started", async () => {
    const { transport, deleted, detached } = setup({
      existing: [
        subscriptionFor(widgets, "sub_all"),
        subscriptionFor(widgets, "sub_fewer", GH_EVENT_TYPES.slice(0, 2)),
        subscriptionFor(gadgets, "sub_other_pr"),
      ],
    });
    transport.finish!([widgets]);
    await transport.drain!();
    expect(deleted).toEqual(["sub_all", "sub_fewer"]);
    expect(detached).toEqual(["sub_all", "sub_fewer"]);
  });

  it("ignores a failed cleanup list without a note", async () => {
    const { transport, deleted, notes } = setup({ listOutput: "not json" });
    transport.finish!([widgets]);
    await transport.drain!();
    expect(deleted).toEqual([]);
    expect(notes).toEqual([]);
  });

  it("never deletes a subscription on a PR that was reopened and watched again", async () => {
    const { transport, deleted, ready } = setup();
    ready([scope(widgets, gadgets)]);
    await settled();
    transport.finish!([widgets]);
    ready([scope(gadgets)]);
    ready([scope(widgets, gadgets)]);
    await settled();
    expect(transport.kept!().map((kept) => kept.id)).toEqual(["sub_8", "sub_7"]);
    expect(deleted).toEqual(["sub_7"]);
    transport.finish!([widgets]);
    expect(deleted).toEqual(["sub_7", "sub_7"]);
  });

  it("leaves a PR alone when it was watched again while the cleanup list was pending", async () => {
    const { transport, deleted, pending, ready } = setup({ holdList: true });
    transport.finish!([widgets]);
    ready([scope(widgets)]);
    pending[0]!.succeed(JSON.stringify([subscriptionFor(widgets, "sub_shared")]));
    await settled();
    expect(deleted).toEqual([]);
  });

  it("matches the PR's subscriptions whatever the casing of the repository", async () => {
    const { transport, deleted } = setup({
      existing: [subscriptionFor({ repo: "ACME/Widgets", pr: 7 }, "sub_cased")],
    });
    transport.finish!([widgets]);
    await transport.drain!();
    expect(deleted).toEqual(["sub_cased"]);
  });

  it("skips cleanup once the source is turned off for the run", async () => {
    const { transport, deleted, ready } = setup({
      createFails: { [resourceOf(widgets)]: NOT_ENABLED },
    });
    ready([scope(widgets)]);
    await settled();
    ready([scope(widgets)]);
    transport.finish!([gadgets]);
    await transport.drain!();
    expect(deleted).toEqual([]);
  });

  it("skips cleanup after close", async () => {
    const { transport, deleted } = setup();
    transport.close();
    transport.finish!([widgets]);
    await transport.drain!();
    expect(deleted).toEqual([]);
  });

  it("drain waits for a pending cleanup list", async () => {
    const { transport, deleted, pending } = setup({ holdList: true });
    transport.finish!([widgets]);
    let drained = false;
    void transport.drain!().then(() => (drained = true));
    await settled();
    expect(drained).toBe(false);
    pending[0]!.succeed(JSON.stringify([subscriptionFor(widgets, "sub_late")]));
    await settled();
    expect(drained).toBe(true);
    expect(deleted).toEqual(["sub_late"]);
  });

  it("drain gives up after five seconds", async () => {
    vi.useFakeTimers();
    const { transport, deleted } = setup({ holdList: true });
    transport.finish!([widgets]);
    const drained = transport.drain!();
    await vi.advanceTimersByTimeAsync(4_999);
    let done = false;
    void drained.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await drained;
    expect(deleted).toEqual([]);
  });
});
