import { describe, expect, it } from "vitest";
import { registerHooks } from "../test-helpers/cli-parser.test-support.mts";
import { main } from "./cli-parser.mts";

registerHooks();

describe("main — subscriptions dispatch", () => {
  it("routes `subscriptions` to its handler, which rejects a URL scope", async () => {
    await main(["node", "shepherd", "subscriptions", "prune", "https://github.com/a/b"]);
    expect(process.exitCode).toBe(64);
  });
});
