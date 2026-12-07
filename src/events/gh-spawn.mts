import { spawn } from "node:child_process";
import type { GhChild } from "./gh-output.mts";

/**
 * Start `gh` with these arguments, stdout and stderr piped. A detached child gets no pipes and
 * survives this process. Kept apart from `gh.mts` so the test setup can replace it everywhere:
 * no test may start a real `gh`.
 */
export function spawnGh(args: readonly string[], options: { detached?: boolean } = {}): GhChild {
  return options.detached
    ? spawn("gh", args, { stdio: "ignore", detached: true })
    : spawn("gh", args, { stdio: ["ignore", "pipe", "pipe"] });
}
