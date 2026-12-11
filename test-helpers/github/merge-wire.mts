import { githubWire } from "./transport-wire.mts";
import type { RestMergeResponse } from "../../src/github/rest-merge.mts";

export const mergeHead = "a".repeat(40);
export const mergeUuid = "630b9d5e-3f2a-4f7e-8b0c-2d5f9a8c1e42";
export const pendingMerge = (): RestMergeResponse => ({
  status: "pending",
  details: {
    message: "Merge request is in progress.",
    uuid: mergeUuid,
    merge_method: "squash",
    merge_action: "direct_merge",
    expected_head_sha: mergeHead,
    bypass_rules: false,
  },
});
export async function mergeWire() {
  const fixture = {
    snapshot: {
      state: "open",
      merged: false,
      draft: false,
      head: { sha: mergeHead },
      base: { ref: "main" },
      merge_commit_sha: "b".repeat(40),
    },
    repoSettings: {
      allow_merge_commit: false,
      allow_squash_merge: true,
      allow_rebase_merge: false,
    } as Record<string, unknown>,
    /** The repository settings answer this status when it is not 200. */
    repoStatus: 200,
    /** Rules of the base branch; a `merge_queue` entry marks a queue repository. */
    rules: [] as Array<{ type: string }>,
    /** Branch rules answer this status when it is not 200. */
    rulesStatus: 200,
    submitStatus: 202,
    submitBody: pendingMerge(),
    pollStatus: 200,
    pollBody: pendingMerge(),
    /** Runs when a synchronous merge request arrives, before it is answered. */
    onSync: undefined as (() => void) | undefined,
    /** Runs when a status read arrives, before it is answered (another run acting meanwhile). */
    onPoll: undefined as (() => void) | undefined,
    /** When set, a repository settings read answers only once the returned promise settles. */
    repoHold: undefined as (() => Promise<void>) | undefined,
    /** When set, the synchronous merge answers only once this settles (an in-flight request). */
    syncHold: undefined as Promise<void> | undefined,
    syncStatus: 405,
    syncBody: { message: "Pull Request is not mergeable" } as Record<string, unknown>,
    failMutation: false,
    mergedOnExpiry: false,
    /** The native stack the PR belongs to; null answers the membership read with no stack. */
    stack: null as null | {
      number: number;
      node_id: string;
      base: { ref: string };
      pull_requests: Array<{ number: number }>;
    },
  };
  const wire = await githubWire((request, response) => {
    if (request.path.includes("/stacks?")) {
      response.end(JSON.stringify(fixture.stack ? [{ number: fixture.stack.number }] : []));
      return;
    }
    const route = request.path.split("?")[0]!;
    if (fixture.stack && route === `/repos/owner/repo/stacks/${fixture.stack.number}`) {
      response.end(JSON.stringify(fixture.stack));
      return;
    }
    if (route === "/repos/owner/repo") {
      const reply = () => {
        response.statusCode = fixture.repoStatus;
        response.end(JSON.stringify(fixture.repoStatus === 200 ? fixture.repoSettings : {}));
      };
      if (fixture.repoHold) void fixture.repoHold().then(reply);
      else reply();
      return;
    }
    if (route === "/repos/owner/repo/branches/main") {
      response.end(
        JSON.stringify({ commit: { sha: "e".repeat(40) }, protection: { enabled: false } }),
      );
      return;
    }
    if (route === "/repos/owner/repo/rules/branches/main") {
      response.statusCode = fixture.rulesStatus;
      response.end(JSON.stringify(fixture.rulesStatus === 200 ? fixture.rules : {}));
      return;
    }
    if (request.path.endsWith("/merge-async") && request.method === "PUT") {
      if (fixture.failMutation) {
        response.destroy();
        return;
      }
      response.statusCode = fixture.submitStatus;
      response.end(JSON.stringify(fixture.submitBody));
    } else if (request.path.endsWith("/merge") && request.method === "PUT") {
      fixture.onSync?.();
      const reply = () => {
        response.statusCode = fixture.syncStatus;
        response.end(JSON.stringify(fixture.syncBody));
      };
      if (fixture.syncHold) void fixture.syncHold.then(reply);
      else reply();
    } else if (request.path.includes("/merge-async/")) {
      fixture.onPoll?.();
      response.statusCode = fixture.pollStatus;
      if (fixture.mergedOnExpiry) fixture.snapshot.merged = true;
      response.end(JSON.stringify(fixture.pollBody));
    } else response.end(JSON.stringify(fixture.snapshot));
  });
  return { ...fixture, wire, fixture };
}
