import { describe, it, expect } from "vitest";
import { registerIterateHooks } from "../../test-helpers/commands/iterate-test-support.mts";
import { buildEscalateHumanMessage } from "./iterate/escalate.mts";

registerIterateHooks();

describe("escalate thread transcripts", () => {
  it("renders every comment of a thread transcript with its comment ID", () => {
    const message = buildEscalateHumanMessage(
      {
        triggers: ["triage-thrash"],
        unresolvedThreads: [
          {
            id: "PRRT_1",
            path: "src/a.ts",
            line: 3,
            author: "alice",
            body: "Root body",
            url: "",
            comments: [
              { id: "PRRC_1", author: "alice", body: "Root body", url: "" },
              { id: "PRRC_2", author: "bob", body: "Reply\nsecond line", url: "" },
            ],
          },
        ],
        ambiguousComments: [],
        changesRequestedReviews: [],
        suggestion: "manual",
      },
      42,
    );

    expect(message).toContain(
      [
        "- thread `PRRT_1` — `src/a.ts:3` (@alice):",
        "",
        "  - comment `PRRC_1` (@alice):",
        "",
        "    > Root body",
        "",
        "  - comment `PRRC_2` (@bob):",
        "",
        "    > Reply",
        "    > second line",
      ].join("\n"),
    );
  });

  it("names a re-surfaced changes-requested review without repeating its body", () => {
    const message = buildEscalateHumanMessage(
      {
        triggers: ["triage-thrash"],
        unresolvedThreads: [],
        ambiguousComments: [],
        changesRequestedReviews: [
          {
            id: "PRR_stale",
            author: "coderabbitai",
            authorType: "Bot",
            body: "",
            staleBotCr: true,
            url: "https://example.test/stale",
          },
          {
            id: "PRR_linked",
            author: "bob",
            authorType: "User",
            body: "Rename it.",
            url: "https://example.test/linked",
          },
          { id: "PRR_new", author: "alice", authorType: "User", body: "Fix the retry loop." },
        ],
        suggestion: "manual",
      },
      42,
    );

    expect(message).toContain(
      "- review [`PRR_stale`](https://example.test/stale) (@coderabbitai · Bot) [already surfaced]\n",
    );
    expect(message).toContain(
      "- review [`PRR_linked`](https://example.test/linked) (@bob · User):",
    );
    expect(message).not.toContain("(@coderabbitai · Bot):");
    expect(message).toContain("- review `PRR_new` (@alice · User):\n\n  > Fix the retry loop.");
  });
});
