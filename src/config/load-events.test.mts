import { describe, expect, it } from "vitest";
import {
  expectConfigError,
  freshLoadConfig,
  writeRc,
} from "../../test-helpers/config/load-test-support.mts";

describe("loadConfig — events", () => {
  it("uses gh by default, with a 120 second gh fallback", async () => {
    const loadConfig = await freshLoadConfig();
    expect(loadConfig().events).toEqual({
      source: "gh",
      "fallback-interval-seconds": 300,
      "gh-fallback-interval-seconds": 120,
    });
  });

  it("opts out with source none and accepts a gh fallback interval", async () => {
    writeRc("events:\n  source: none\n  gh-fallback-interval-seconds: 600\n");
    const loadConfig = await freshLoadConfig();
    expect(loadConfig().events).toMatchObject({
      source: "none",
      "gh-fallback-interval-seconds": 600,
    });
  });

  it("accepts hook-harness and a fallback interval", async () => {
    writeRc("events:\n  source: hook-harness\n  fallback-interval-seconds: 120\n");
    const loadConfig = await freshLoadConfig();
    expect(loadConfig().events).toEqual({
      source: "hook-harness",
      "fallback-interval-seconds": 120,
      "gh-fallback-interval-seconds": 120,
    });
  });

  it.each([
    "events:\n  source: github\n",
    "events:\n  fallback-interval-seconds: 0\n",
    "events:\n  fallback-interval-seconds: 86401\n",
    "events:\n  gh-fallback-interval-seconds: 0\n",
    "events:\n  gh-fallback-interval-seconds: 86401\n",
    "events:\n  fallbackIntervalSeconds: 60\n",
    "events:\n  url: https://example.com\n",
  ])("rejects %j", async (yaml) => {
    writeRc(yaml);
    await expectConfigError("`events");
  });
});
