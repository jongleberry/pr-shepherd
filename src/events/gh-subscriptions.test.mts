import { afterEach, describe, expect, it } from "vitest";
import { GH_EVENT_TYPES } from "./gh-output.mts";
import {
  closeAll,
  gadgets,
  scope,
  settled,
  setup,
  subscriptionFor,
  widgets,
} from "../../test-helpers/events/gh.test-support.mts";

afterEach(closeAll);

describe("gh event subscriptions", () => {
  it("reuses a subscription that already exists for the PR and never deletes it", async () => {
    const { transport, children, created, deleted, ready } = setup({
      existing: [subscriptionFor(widgets, "sub_shared")],
    });
    ready([scope(widgets)]);
    await settled();
    expect(children[0]!.args).toEqual([
      "event",
      "listen",
      "--subscription",
      "sub_shared",
      "--follow",
    ]);
    expect(created).toEqual([]);
    transport.close();
    await settled();
    expect(deleted).toEqual([]);
  });

  it("creates its own when the existing one has other event types or another PR", async () => {
    const { created, ready } = setup({
      existing: [
        subscriptionFor(widgets, "sub_fewer", GH_EVENT_TYPES.slice(0, 2)),
        subscriptionFor(gadgets, "sub_other_pr"),
      ],
    });
    ready([scope(widgets)]);
    await settled();
    expect(created).toEqual(["sub_7"]);
  });

  it("does not own what it created when the list may be missing subscriptions", async () => {
    const existing = Array.from({ length: 1000 }, (_, index) =>
      subscriptionFor({ repo: "acme/x", pr: index + 100 }, `sub_x${index}`),
    );
    const { transport, created, deleted, ready } = setup({ existing });
    ready([scope(widgets)]);
    await settled();
    expect(created).toEqual(["sub_7"]);
    transport.close();
    await settled();
    expect(deleted).toEqual([]);
  });
});
