import { describe, it, expect } from "vitest";
import {
  expectConfigError,
  freshLoadConfig,
  writeRc,
} from "../../test-helpers/config/load-test-support.mts";

describe("loadConfig — iterate.branch-update", () => {
  it("defaults to rebase", async () => {
    const loadConfig = await freshLoadConfig();
    expect(loadConfig().iterate["branch-update"]).toBe("rebase");
  });

  it.each(["rebase", "merge"] as const)("accepts %s from the rc file", async (method) => {
    writeRc(`iterate:\n  branch-update: ${method}\n`);
    const loadConfig = await freshLoadConfig();
    expect(loadConfig().iterate["branch-update"]).toBe(method);
  });

  it("rejects an unknown method, naming the file and key", async () => {
    writeRc("iterate:\n  branch-update: squash\n");
    await expectConfigError(".pr-shepherdrc.yml", "`iterate.branch-update`");
  });
});
