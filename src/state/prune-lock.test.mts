import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveStateBase } from "./base.mts";
import { acquirePruneLock, releasePruneLock } from "./prune-lock.mts";

const lockPath = (): string => join(resolveStateBase(), "subscriptions-prune.lock.json");
const OTHER = 424242;

afterEach(() => {
  releasePruneLock();
  vi.restoreAllMocks();
});

describe("prune lock", () => {
  it("is a file in the root of the state directory, held by this process, and released", () => {
    expect(acquirePruneLock()).toEqual({ acquired: true });
    expect(JSON.parse(readFileSync(lockPath(), "utf8"))).toMatchObject({ pid: process.pid });
    releasePruneLock();
    expect(existsSync(lockPath())).toBe(false);
  });

  it("reports a live holder as busy, with its pid, and leaves its lock alone", () => {
    expect(acquirePruneLock()).toEqual({ acquired: true });
    releasePruneLock();
    writeFileSync(lockPath(), JSON.stringify({ pid: OTHER, flags: [] }));
    vi.spyOn(process, "kill").mockImplementation((() => true) as never);
    expect(acquirePruneLock()).toEqual({
      acquired: false,
      holder: { pid: OTHER, flags: [] },
    });
    releasePruneLock();
    expect(JSON.parse(readFileSync(lockPath(), "utf8"))).toMatchObject({ pid: OTHER });
  });

  it("takes over a lock whose process is dead", () => {
    writeFileSync(lockPath(), JSON.stringify({ pid: OTHER, flags: [] }));
    vi.spyOn(process, "kill").mockImplementation((() => {
      throw Object.assign(new Error("no such process"), { code: "ESRCH" });
    }) as never);
    expect(acquirePruneLock()).toEqual({ acquired: true });
    expect(JSON.parse(readFileSync(lockPath(), "utf8"))).toMatchObject({ pid: process.pid });
  });

  it("does nothing when released without holding the lock", () => {
    expect(() => releasePruneLock()).not.toThrow();
  });
});
