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

  it("skips list rows it cannot read and treats missing event types as none", async () => {
    const { children, created, ready } = setup({
      listOutput: JSON.stringify([
        null,
        { id: 7, resourceUrl: "https://github.com/acme/widgets/pull/7" },
        { id: "sub_no_types", resourceUrl: "https://github.com/acme/widgets/pull/7" },
        {
          id: "sub_bad_types",
          resourceUrl: "https://github.com/acme/widgets/pull/7",
          eventTypes: "x",
        },
      ]),
    });
    ready([scope(widgets)]);
    await settled();
    expect(created).toEqual(["sub_7"]);
    expect(children[0]!.args[3]).toBe("sub_7");
  });
});
