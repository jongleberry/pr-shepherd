import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  makeOpts,
  makeReport,
  mockRunCheck,
  registerIterateHooks,
} from "../../test-helpers/commands/iterate-test-support.mts";
import { formatIterateResult } from "../cli/iterate-formatter.mts";
import { runIterate } from "./iterate/index.mts";

registerIterateHooks();

let stateDir: string;
beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), "shepherd-head-change-"));
  vi.stubEnv("PR_SHEPHERD_STATE_DIR", stateDir);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(stateDir, { recursive: true, force: true });
});

const change = { requestedAtUnix: 100, pushedAtUnix: 200, headAtRequest: "old111" };
const autoMerge = {
  enabled: false,
  inQueue: false,
  autoMergeRequest: { mergeMethod: "SQUASH", enabledAtUnix: 100 },
  headChangedSinceRequest: change,
};
const DISABLE = "gh pr merge 42 --repo owner/repo --disable-auto";

function serveReport(mergeQueue: object, extra: Record<string, unknown> = {}) {
  mockRunCheck.mockResolvedValue(makeReport({ headSha: "new222", mergeQueue, ...extra } as never));
}

describe("runIterate — head changed after the merge request", () => {
  it("triages once with both heads and the disable command, then waits", async () => {
    serveReport(autoMerge);
    const first = await runIterate(makeOpts({ merge: true }));
    expect(first.action).toBe("triage");
    const text = formatIterateResult(first);
    expect(text).toContain("moved from `old111` to `new222`");
    expect(text).toContain(DISABLE);
    expect(text).not.toContain("dequeuePullRequest");

    const second = await runIterate(makeOpts({ merge: true }));
    expect(second.action).toBe("wait");
    expect(formatIterateResult(second)).toContain("**head changed since merge request**");
  });

  it("warns without --merge, since the merge command may have been run directly", async () => {
    serveReport(autoMerge);
    expect((await runIterate(makeOpts())).action).toBe("triage");
  });

  it("does not repeat when auto-merge becomes a queue entry, but does for a new head", async () => {
    serveReport(autoMerge);
    await runIterate(makeOpts({ merge: true }));
    const queued = { enabled: true, inQueue: true, headChangedSinceRequest: change };
    serveReport(queued);
    expect((await runIterate(makeOpts({ merge: true }))).action).toBe("wait");

    serveReport(queued, { headSha: "new333" });
    const text = formatIterateResult(await runIterate(makeOpts({ merge: true })));
    expect(text).toContain("dequeuePullRequest");
    expect(text).not.toContain("--disable-auto");
  });

  it.each([
    ["a debounce preview", { persistSeen: false }, {}],
    ["a reused cached report", {}, { fingerprintReused: true }],
  ])("does not consume the triage tick on %s", async (_name, opts, extra) => {
    serveReport(autoMerge, extra);
    await runIterate(makeOpts({ merge: true, ...opts }));
    serveReport(autoMerge);
    expect((await runIterate(makeOpts({ merge: true }))).action).toBe("triage");
  });

  it("escalates when the marker cannot be saved", async () => {
    const file = join(stateDir, "file");
    writeFileSync(file, "");
    vi.stubEnv("PR_SHEPHERD_STATE_DIR", file);
    serveReport(autoMerge);
    const result = await runIterate(makeOpts({ merge: true }));
    expect(result.action).toBe("escalate");
    if (result.action === "escalate")
      expect(result.escalate.suggestion).toContain("head-change-seen.json");
  });

  it("waits and says so when the comparison is unknown", async () => {
    serveReport({
      enabled: false,
      inQueue: false,
      autoMergeRequest: { mergeMethod: "SQUASH" },
      headChangeUnknown: true,
    });
    const result = await runIterate(makeOpts({ merge: true }));
    expect(result.action).toBe("wait");
    expect(formatIterateResult(result)).toContain("head change since merge request unknown");
  });
});
