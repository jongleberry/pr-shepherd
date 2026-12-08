import { afterEach, describe, expect, it } from "vitest";
import {
  closeAll,
  gadgets,
  resourceOf,
  scope,
  settled,
  setup,
  subscriptionFor,
  widgets,
  NOT_ENABLED,
} from "../../test-helpers/events/gh.test-support.mts";

afterEach(closeAll);

describe("gh transport finish racing the first subscription lookup", () => {
  it("deletes a subscription the late lookup created, and records and listens on nothing", async () => {
    const { transport, children, deleted, detached, pending, ready } = setup({ holdList: true });
    ready([scope(widgets)]);
    transport.finish!([widgets]);
    // The cleanup list answers first and finds nothing; then the lookup's own list answers.
    pending[1]!.succeed("[]");
    await settled();
    pending[0]!.succeed("[]");
    await settled();
    expect(deleted).toEqual(["sub_7"]);
    expect(detached).toEqual(["sub_7"]);
    expect(transport.kept!()).toEqual([]);
    expect(children).toEqual([]);
  });

  it("records nothing for a subscription the late lookup reused, which the cleanup deleted", async () => {
    const existing = subscriptionFor(widgets, "sub_shared");
    const { transport, children, created, deleted, pending, ready } = setup({ holdList: true });
    ready([scope(widgets)]);
    transport.finish!([widgets]);
    pending[1]!.succeed(JSON.stringify([existing]));
    await settled();
    expect(deleted).toEqual(["sub_shared"]);
    pending[0]!.succeed(JSON.stringify([existing]));
    await settled();
    expect(created).toEqual([]);
    expect(deleted).toEqual(["sub_shared"]);
    expect(transport.kept!()).toEqual([]);
    expect(children).toEqual([]);
  });

  it("does not delete a subscription a late create returns once the source is off", async () => {
    const { transport, children, created, deleted, pending, ready } = setup({
      holdCreate: true,
      createFails: { [resourceOf(gadgets)]: NOT_ENABLED },
    });
    // The widgets create is sent and held; the gadgets create hits an account-level refusal.
    ready([scope(widgets, gadgets)]);
    await settled();
    expect(pending).toHaveLength(1);
    // The next wait turns the source off, then a tick sees the widgets PR end.
    ready([scope(widgets, gadgets)]);
    transport.finish!([widgets]);
    pending[0]!.succeed(JSON.stringify({ id: "sub_7" }));
    await settled();
    expect(created).toEqual(["sub_7"]);
    expect(deleted).toEqual([]);
    expect(transport.kept!()).toEqual([]);
    expect(children).toEqual([]);
  });

  it("still records a lookup that completes before the PR ends", async () => {
    const { transport, children, deleted, ready } = setup();
    ready([scope(widgets)]);
    await settled();
    expect(transport.kept!()).toEqual([{ repo: "acme/widgets", pr: 7, id: "sub_7" }]);
    expect(children).toHaveLength(1);
    transport.finish!([widgets]);
    expect(deleted).toEqual(["sub_7"]);
  });
});

describe("gh transport finish once the source is off", () => {
  it("does not report an ended PR as kept, though nothing is deleted", async () => {
    const gadgets = { repo: "acme/gadgets", pr: 8 };
    const { transport, deleted, ready } = setup({
      createFails: { "https://github.com/acme/gadgets/pull/8": NOT_ENABLED },
    });
    ready([scope(widgets)]);
    await settled();
    expect(transport.kept!()).toEqual([{ repo: "acme/widgets", pr: 7, id: "sub_7" }]);
    // An account-level refusal on another PR turns the source off for the run.
    ready([scope(widgets, gadgets)]);
    await settled();
    ready([scope(widgets, gadgets)]);
    transport.finish!([widgets]);
    await transport.drain!();
    expect(deleted).toEqual([]);
    expect(transport.kept!()).toEqual([]);
  });

  it("does not report an ended PR as kept after close either", async () => {
    const { transport, deleted, ready } = setup();
    ready([scope(widgets)]);
    await settled();
    transport.close();
    transport.finish!([widgets]);
    expect(deleted).toEqual([]);
    expect(transport.kept!()).toEqual([]);
  });
});
