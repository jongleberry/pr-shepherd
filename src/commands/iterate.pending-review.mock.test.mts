import { describe, expect, it } from "vitest";
import {
  makeOpts,
  makeReport,
  mockRunCheck,
  mockUpdateReadyDelay,
  registerIterateHooks,
} from "../../test-helpers/commands/iterate-test-support.mts";
import { makeThread } from "../../test-helpers/commands/iterate-thread-test-support.mts";
import type { ViewerAuthorization } from "../types/github.mts";
import { hashBody, loadSeenMap, markSeen } from "../state/seen-comments.mts";
import { runIterate } from "./iterate/index.mts";

registerIterateHooks();

function authorization(viewerPendingReviews?: number): ViewerAuthorization {
  return {
    repositoryPermission: "WRITE",
    viewerCanUpdate: true,
    ...(viewerPendingReviews !== undefined && { viewerPendingReviews }),
    headRepositoryPermission: "WRITE",
  };
}

describe("runIterate — this login holds a pending review (issue 948)", () => {
  it("escalates pending-review instead of printing review work", async () => {
    mockRunCheck.mockResolvedValue(
      makeReport({
        status: "UNRESOLVED_COMMENTS",
        threads: {
          actionable: [makeThread({ id: "PRRT_a" })],
          resolutionOnly: [],
          autoResolved: [],
          autoResolveErrors: [],
          firstLook: [],
        },
        viewerAuthorization: authorization(1),
      }),
    );

    const result = await runIterate(makeOpts());

    expect(result.action).toBe("escalate");
    if (result.action !== "escalate") return;
    expect(result.escalate.triggers).toEqual(["pending-review"]);
    expect(result.escalate.unresolvedThreads).toEqual([]);
    expect(result.escalate.humanMessage).toContain("pending review");
  });

  it("goes on to the ready path when the count is zero or unknown", async () => {
    mockUpdateReadyDelay.mockResolvedValue({
      isReady: false,
      shouldCancel: false,
      remainingSeconds: 60,
    });
    for (const count of [0, undefined]) {
      mockRunCheck.mockResolvedValue(
        makeReport({ status: "READY", viewerAuthorization: authorization(count) }),
      );
      const result = await runIterate(makeOpts());
      expect(result.action).not.toBe("escalate");
    }
  });

  it("holds an edited PR comment, writing no marker, while the review is pending", async () => {
    const key = { owner: "owner", repo: "repo", pr: 42 };
    await markSeen(key, "c-pending", "original");
    mockRunCheck.mockResolvedValue(
      makeReport({
        status: "READY",
        viewerAuthorization: authorization(1),
        comments: {
          actionable: [],
          firstLook: [],
          edited: [
            {
              id: "c-pending",
              isMinimized: true,
              author: "coderabbitai",
              authorType: "Bot",
              body: "regenerated",
              url: "",
              createdAtUnix: 0,
              edited: true,
            },
          ],
        },
      }),
    );

    const result = await runIterate(makeOpts());

    expect(result.action).toBe("escalate");
    expect(result).not.toHaveProperty("editedComments");
    expect((await loadSeenMap(key)).get("c-pending")?.bodyHash).toBe(hashBody("original"));
  });
});
