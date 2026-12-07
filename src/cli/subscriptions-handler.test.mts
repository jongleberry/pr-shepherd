import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShepherdError } from "../exit-codes.mts";

vi.mock("../commands/subscriptions-prune.mts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../commands/subscriptions-prune.mts")>()),
  runSubscriptionsPrune: vi.fn(),
}));

import { runSubscriptionsPrune } from "../commands/subscriptions-prune.mts";
import { helpKeyForArgs, USAGE } from "./help.mts";
import { handleSubscriptions } from "./subscriptions-handler.mts";

let stdout: string[];
let stderr: string[];

beforeEach(() => {
  stdout = [];
  stderr = [];
  process.exitCode = undefined;
  vi.mocked(runSubscriptionsPrune)
    .mockReset()
    .mockResolvedValue({
      deleted: [{ repo: "acme/widgets", pr: 1, id: "sub_1" }],
      kept: 2,
    });
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr.push(String(chunk));
    return true;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe("subscriptions prune command", () => {
  it("covers the whole account with no argument and prints text", async () => {
    await handleSubscriptions(["prune"]);
    expect(runSubscriptionsPrune).toHaveBeenCalledWith(undefined);
    expect(stdout.join("")).toBe("- deleted `sub_1` (acme/widgets#1)\n\n1 deleted, 2 kept\n");
    expect(process.exitCode).toBeUndefined();
  });

  it("scopes to an owner or an owner/repo and prints JSON on request", async () => {
    await handleSubscriptions(["prune", "acme", "--format", "json"]);
    expect(runSubscriptionsPrune).toHaveBeenLastCalledWith({ owner: "acme" });
    expect(JSON.parse(stdout.join(""))).toEqual({
      deleted: [{ repo: "acme/widgets", pr: 1, id: "sub_1" }],
      kept: 2,
    });
    await handleSubscriptions(["prune", "--format=text", "acme/widgets", "--transport", "rest"]);
    expect(runSubscriptionsPrune).toHaveBeenLastCalledWith({ owner: "acme", repo: "widgets" });
  });

  it.each([
    ["a URL", ["prune", "https://github.com/acme/widgets"]],
    ["too many slashes", ["prune", "acme/widgets/extra"]],
    ["an empty repo", ["prune", "acme/"]],
    ["two scopes", ["prune", "acme", "other"]],
    ["a bad format", ["prune", "--format", "yaml"]],
    ["a bad transport", ["prune", "--transport", "carrier-pigeon"]],
    ["an unknown flag", ["prune", "--all"]],
    ["no subcommand", []],
    ["another subcommand", ["list"]],
  ])("rejects %s with a usage error before any I/O", async (_name, args) => {
    await handleSubscriptions(args);
    expect(process.exitCode).toBe(64);
    expect(runSubscriptionsPrune).not.toHaveBeenCalled();
    expect(stderr.join("")).toContain("subscriptions prune");
  });

  it("prints help before validation or I/O", async () => {
    await handleSubscriptions(["prune", "--help", "https://nope"]);
    expect(stdout.join("")).toBe(`${USAGE["subscriptions prune"]}\n`);
    expect(runSubscriptionsPrune).not.toHaveBeenCalled();
    expect(helpKeyForArgs(["subscriptions", "prune", "-h"])).toBe("subscriptions prune");
  });

  it("exits with the error's code when the prune fails", async () => {
    vi.mocked(runSubscriptionsPrune).mockRejectedValue(
      new ShepherdError("gh event subscription list failed: no login", 69),
    );
    await handleSubscriptions(["prune"]);
    expect(process.exitCode).toBe(69);
    expect(stderr.join("")).toContain("gh event subscription list failed: no login");
  });
});
