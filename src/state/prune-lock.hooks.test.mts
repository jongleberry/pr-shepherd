import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

async function load() {
  const handlers = new Map<string, () => void>();
  const record = (event: string, handler: () => void) => {
    handlers.set(event, handler);
    return process;
  };
  const on = vi.spyOn(process, "on").mockImplementation(record as never);
  const once = vi.spyOn(process, "once").mockImplementation(record as never);
  const kill = vi.spyOn(process, "kill").mockImplementation((() => true) as never);
  const lock = await import("./prune-lock.mts");
  const { resolveStateBase } = await import("./base.mts");
  return {
    handlers,
    on,
    once,
    kill,
    lock,
    file: join(resolveStateBase(), "subscriptions-prune.lock.json"),
  };
}

describe("prune lock process hooks", () => {
  it("hooks exit and the three signals once, however often it is taken", async () => {
    const { on, once, lock } = await load();
    lock.acquirePruneLock();
    lock.releasePruneLock();
    lock.acquirePruneLock();
    expect(on.mock.calls.filter(([event]) => event === "exit")).toHaveLength(1);
    expect(once.mock.calls.map(([event]) => event)).toEqual(["SIGINT", "SIGTERM", "SIGHUP"]);
    lock.releasePruneLock();
  });

  it("releases the lock on exit", async () => {
    const { handlers, lock, file } = await load();
    lock.acquirePruneLock();
    expect(existsSync(file)).toBe(true);
    handlers.get("exit")!();
    expect(existsSync(file)).toBe(false);
  });

  it("releases the lock on a signal, then re-raises it", async () => {
    const { handlers, kill, lock, file } = await load();
    lock.acquirePruneLock();
    handlers.get("SIGTERM")!();
    expect(existsSync(file)).toBe(false);
    expect(kill).toHaveBeenCalledWith(process.pid, "SIGTERM");
  });
});
