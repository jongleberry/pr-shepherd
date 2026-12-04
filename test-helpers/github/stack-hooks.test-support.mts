import type { ServerResponse } from "node:http";

/**
 * When the PR leaves or joins the native stack: during the repository settings read (which
 * validation and default-method resolution both make), or as the synchronous merge arrives. A
 * bounce joins for the synchronous merge, which GitHub refuses, and leaves right after it.
 * `deny-on-settings` keeps membership but refuses later stack reads with a 403.
 */
export type StackChange =
  | "drop-on-settings"
  | "join-on-settings"
  | "join-on-sync-merge"
  | "bounce-on-sync-merge"
  | "deny-on-settings";
interface StackFixture<Stack> {
  nativeStack: Stack | null;
  stackChange?: StackChange | undefined;
  stackListStatus?: number;
}

export function onSettingsRead<Stack>(fixture: StackFixture<Stack>, stack: Stack) {
  if (fixture.stackChange === "drop-on-settings") fixture.nativeStack = null;
  if (fixture.stackChange === "join-on-settings") fixture.nativeStack = structuredClone(stack);
  if (fixture.stackChange === "deny-on-settings") fixture.stackListStatus = 403;
}

/** GitHub refuses a synchronous merge for a PR in a native stack and merges a standalone one. */
export function syncMerge<Stack>(
  response: ServerResponse,
  fixture: StackFixture<Stack>,
  stack: Stack,
): void {
  const bounce = fixture.stackChange === "bounce-on-sync-merge";
  if (fixture.stackChange === "join-on-sync-merge" || bounce)
    fixture.nativeStack = structuredClone(stack);
  const stacked = fixture.nativeStack !== null;
  if (bounce) fixture.nativeStack = null;
  response.statusCode = stacked ? 405 : 200;
  response.end(
    JSON.stringify(
      stacked
        ? { message: "Pull request in a stack must be merged asynchronously" }
        : { merged: true, sha: "e".repeat(40), message: "Pull Request successfully merged" },
    ),
  );
}
