import { spawn } from "node:child_process";
import type { GhChild } from "./gh-output.mts";

/**
 * Start `gh` with these arguments, stdout and stderr piped. Kept apart from `gh.mts` so the
 * test setup can replace it everywhere: no test may start a real `gh event listen`.
 */
export function spawnGh(args: readonly string[]): GhChild {
  return spawn("gh", args, { stdio: ["ignore", "pipe", "pipe"] });
}
