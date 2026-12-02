import { describe, expect, it, vi } from "vitest";

const { seen } = vi.hoisted(() => ({ seen: [] as boolean[] }));
vi.mock("./base.mts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./base.mts")>();
  const { isReadOnly } = await import("../execution-context.mts");
  return {
    ...actual,
    resolvePrStatePath: (...args: Parameters<typeof actual.resolvePrStatePath>) => {
      seen.push(isReadOnly());
      return actual.resolvePrStatePath(...args);
    },
  };
});

import { inspectWatcher } from "./watch-lock.mts";

describe("inspectWatcher", () => {
  it("resolves state inside a read-only scope, so no shared state directory is created", () => {
    expect(inspectWatcher({ owner: "acme", name: "ro-scope" }, 5)).toEqual({ state: "none" });
    expect(seen).toEqual([true]);
  });
});
