import type { ServerResponse } from "node:http";

/**
 * GitHub refuses a synchronous merge for a PR in a native stack and merges a standalone one.
 * `joinStackOnSyncMerge` adds the PR to `stack` as the merge arrives, after every earlier check.
 */
export function serveSyncMerge<Stack>(
  response: ServerResponse,
  fixture: { nativeStack: Stack | null; joinStackOnSyncMerge: boolean },
  stack: Stack,
): void {
  if (fixture.joinStackOnSyncMerge) fixture.nativeStack = structuredClone(stack);
  const stacked = fixture.nativeStack !== null;
  response.statusCode = stacked ? 405 : 200;
  response.end(
    JSON.stringify(
      stacked
        ? { message: "Pull request in a stack must be merged asynchronously" }
        : { merged: true, sha: "e".repeat(40), message: "Pull Request successfully merged" },
    ),
  );
}
