import { beforeEach, describe, expect, it, vi } from "vitest";
import { GH_EVENT_TYPES } from "../events/gh-output.mts";
import { FakeChild } from "../../test-helpers/events/gh.test-support.mts";

vi.mock("../github/pr-states.mts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../github/pr-states.mts")>()),
  readPrStates: vi.fn(),
}));

import { readPrStates, type PrState } from "../github/pr-states.mts";
import {
  formatPruneResult,
  parsePruneScope,
  runSubscriptionsPrune,
} from "./subscriptions-prune.mts";

const row = (id: string, resourceUrl: string, eventTypes: readonly string[] = GH_EVENT_TYPES) => ({
  id,
  resourceUrl,
  eventTypes,
});
const pull = (repo: string, pr: number): string => `https://github.com/${repo}/pull/${pr}`;

interface Fake {
  list?: unknown;
  listFails?: string;
  deleteFails?: string[];
}

function fakeGh(fake: Fake) {
  const deleted: string[] = [];
  const spawn = (args: readonly string[]) => {
    const child = new FakeChild(args);
    if (args[2] === "list") {
      if (fake.listFails) child.fail(fake.listFails);
      else child.succeed(JSON.stringify(fake.list ?? []));
    } else if (fake.deleteFails?.includes(args[3]!)) {
      child.fail("HTTP 500");
    } else {
      deleted.push(args[3]!);
      child.succeed("");
    }
    return child;
  };
  return { spawn, deleted };
}

const states = (entries: Record<string, PrState>) =>
  vi.mocked(readPrStates).mockImplementation(async (refs) => {
    const found = new Map<string, PrState>();
    for (const ref of refs) {
      const state = entries[`${ref.owner}/${ref.repo}#${ref.pr}`];
      if (state) found.set(`${ref.owner}/${ref.repo}#${ref.pr}`.toLowerCase(), state);
    }
    return found;
  });

const account = [
  row("sub_merged", pull("Acme/Widgets", 1)),
  row("sub_other_types", pull("acme/widgets", 1), GH_EVENT_TYPES.slice(0, 2)),
  row("sub_open", pull("acme/widgets", 2)),
  row("sub_closed", pull("acme/gadgets", 3)),
  row("sub_elsewhere", pull("other/repo", 4)),
  row("sub_unreadable", pull("other/hidden", 5)),
  row("sub_issue", "https://github.com/acme/widgets/issues/9"),
];
const known = {
  "Acme/Widgets#1": "MERGED",
  "acme/widgets#1": "MERGED",
  "acme/widgets#2": "OPEN",
  "acme/gadgets#3": "CLOSED",
  "other/repo#4": "MERGED",
} as const;

beforeEach(() => {
  vi.clearAllMocks();
  states(known);
});

describe("parsePruneScope", () => {
  it("accepts an owner or an owner/repo", () => {
    expect(parsePruneScope("acme")).toEqual({ owner: "acme" });
    expect(parsePruneScope("acme/widgets")).toEqual({ owner: "acme", repo: "widgets" });
  });

  it.each(["https://github.com/acme/widgets", "a/b/c", "acme/", "/widgets", "", "a b"])(
    "rejects %j",
    (value) => {
      expect(parsePruneScope(value)).toBeUndefined();
    },
  );
});

describe("runSubscriptionsPrune", () => {
  it("covers the whole account with no scope, whatever the event types", async () => {
    const { spawn, deleted } = fakeGh({ list: account });
    const result = await runSubscriptionsPrune(undefined, spawn);
    expect(deleted).toEqual(["sub_merged", "sub_other_types", "sub_closed", "sub_elsewhere"]);
    expect(result).toEqual({
      deleted: [
        { repo: "Acme/Widgets", pr: 1, id: "sub_merged" },
        { repo: "acme/widgets", pr: 1, id: "sub_other_types" },
        { repo: "acme/gadgets", pr: 3, id: "sub_closed" },
        { repo: "other/repo", pr: 4, id: "sub_elsewhere" },
      ],
      kept: 2,
    });
    const asked = vi.mocked(readPrStates).mock.calls[0]![0];
    expect(asked.map((ref) => `${ref.owner}/${ref.repo}#${ref.pr}`)).toEqual([
      "acme/widgets#1",
      "acme/widgets#2",
      "acme/gadgets#3",
      "other/repo#4",
      "other/hidden#5",
    ]);
  });

  it("limits an owner scope to that user or organization, ignoring case", async () => {
    const { spawn, deleted } = fakeGh({ list: account });
    const result = await runSubscriptionsPrune({ owner: "ACME" }, spawn);
    expect(deleted).toEqual(["sub_merged", "sub_other_types", "sub_closed"]);
    expect(result.kept).toBe(1);
  });

  it("limits a repo scope to that repository, ignoring case", async () => {
    const { spawn, deleted } = fakeGh({ list: account });
    const result = await runSubscriptionsPrune({ owner: "acme", repo: "WIDGETS" }, spawn);
    expect(deleted).toEqual(["sub_merged", "sub_other_types"]);
    expect(result.kept).toBe(1);
  });

  it("reports a subscription gh could not delete and does not count it kept", async () => {
    const { spawn, deleted } = fakeGh({ list: account, deleteFails: ["sub_closed"] });
    const result = await runSubscriptionsPrune({ owner: "acme" }, spawn);
    expect(deleted).toEqual(["sub_merged", "sub_other_types"]);
    expect(result.failed).toEqual([{ repo: "acme/gadgets", pr: 3, id: "sub_closed" }]);
    expect(result.kept).toBe(1);
  });

  it("reads no state and deletes nothing when nothing is in scope", async () => {
    const { spawn, deleted } = fakeGh({ list: account });
    expect(await runSubscriptionsPrune({ owner: "nobody" }, spawn)).toEqual({
      deleted: [],
      kept: 0,
    });
    expect(deleted).toEqual([]);
  });

  it("fails with a precondition error when gh cannot list", async () => {
    const { spawn } = fakeGh({ listFails: "not logged in" });
    await expect(runSubscriptionsPrune(undefined, spawn)).rejects.toMatchObject({
      message: "gh event subscription list failed: not logged in",
      exitCode: 69,
    });
  });
});

describe("formatPruneResult", () => {
  it("lists what was deleted and failed, then the counts", () => {
    expect(
      formatPruneResult({
        deleted: [{ repo: "a/b", pr: 1, id: "sub_1" }],
        kept: 2,
        failed: [{ repo: "a/b", pr: 2, id: "sub_2" }],
      }),
    ).toBe("- deleted `sub_1` (a/b#1)\n- could not delete `sub_2` (a/b#2)\n\n1 deleted, 2 kept");
  });

  it("is only the counts when nothing was deleted", () => {
    expect(formatPruneResult({ deleted: [], kept: 0 })).toBe("0 deleted, 0 kept");
  });
});
