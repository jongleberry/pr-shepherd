import { afterEach, describe, expect, it, vi } from "vitest";
import { onProcessEnd } from "./gh-output.mts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("onProcessEnd", () => {
  it("stops on a signal, then re-raises the signal so the process still ends", () => {
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
    const stop = vi.fn();
    const unhook = onProcessEnd(stop);
    process.emit("SIGHUP", "SIGHUP");
    expect(stop).toHaveBeenCalledOnce();
    expect(kill).toHaveBeenCalledWith(process.pid, "SIGHUP");
    unhook();
  });

  it("stops on exit until unhooked", () => {
    const stop = vi.fn();
    const unhook = onProcessEnd(stop);
    process.emit("exit", 0);
    unhook();
    process.emit("exit", 0);
    expect(stop).toHaveBeenCalledOnce();
  });
});
