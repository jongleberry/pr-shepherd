import { afterEach, describe, expect, it } from "vitest";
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

const off = (reason: string): string =>
  `events: gh event listen is unavailable (${reason}); polling normally`;

describe("createGhTransport start failures", () => {
  it.each(["subscription", "listen"] as const)(
    "is off for the run when gh cannot be started for %s",
    async (throwOn) => {
      const { notes, ready } = setup({ throwOn });
      ready([scope(widgets)]);
      await settled();
      expect(ready([scope(widgets)])).toBe(false);
      expect(notes).toEqual([off("could not start gh (spawn EAGAIN)")]);
    },
  );

  it("is off for the run when a listener cannot be started", async () => {
    const { children, notes, ready } = setup();
    ready([scope(widgets)]);
    await settled();
    children[0]!.emit("error", new Error("spawn gh EACCES"));
    expect(ready([scope(widgets)])).toBe(false);
    expect(notes).toEqual([off("could not start gh (spawn gh EACCES)")]);
  });

  it("is off for the run when the subscription list is not JSON", async () => {
    const { notes, ready } = setup({ listOutput: "not json" });
    ready([scope(widgets)]);
    await settled();
    expect(ready([scope(widgets)])).toBe(false);
    expect(notes).toEqual([off("gh event subscription list printed no JSON list")]);
  });

  it("drops a reused subscription without deleting it when its PR left while listing", async () => {
    const { children, deleted, ready } = setup({
      existing: [subscriptionFor(widgets, "sub_shared")],
    });
    ready([scope(widgets)]);
    ready([scope(gadgets)]);
    await settled();
    expect(children.map((child) => child.args[3])).toEqual(["sub_8"]);
    expect(deleted).toEqual([]);
  });
});
