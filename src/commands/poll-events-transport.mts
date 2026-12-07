import { createHookHarnessTransport } from "../events/hook-harness.mts";
import { createGhTransport } from "../events/gh.mts";
import { spawnGh } from "../events/gh-spawn.mts";
import type { EventTransport } from "../events/types.mts";

export async function createTransport(
  source: "gh" | "hook-harness",
  startMs: number,
  note: (message: string) => void,
): Promise<EventTransport> {
  if (source === "gh") return createGhTransport({ spawn: spawnGh, note });
  return createHookHarnessTransport(startMs);
}
