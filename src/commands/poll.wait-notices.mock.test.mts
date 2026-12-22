import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IterateResult } from "../types.mts";
vi.mock("./iterate/index.mts", () => ({ runIterate: vi.fn() }));
vi.mock("../util/sleep.mts", () => ({ sleep: vi.fn().mockResolvedValue(undefined) }));

import { readHeldReviewIds } from "../state/held-review-seen.mts";
import { runIterate } from "./iterate/index.mts";
import { runPoll } from "./poll.mts";

const mockRunIterate = vi.mocked(runIterate);
const change = { requestedAtUnix: 100, pushedAtUnix: 200, currentHead: "new222" };
const tick = (action: string, headChange?: object, extra: object = {}) =>
  ({
    action,
    pr: 42,
    repo: "acme/widgets",
    baseBranch: "main",
    mergeStateStatus: "BLOCKED",
    state: "OPEN",
    log: "WAIT: waiting",
    inProgressChecks: [],
    mergeQueue: {
      enabled: true,
      inQueue: true,
      ...(headChange && { headChangedSinceRequest: headChange }),
    },
    ...extra,
  }) as unknown as IterateResult;

const poll = (untilTerminal = true) =>
  runPoll({
    prNumber: 42,
    format: "text",
    intervalSeconds: 60,
    timeoutSeconds: 1,
    debounceSeconds: 0,
    untilTerminal,
  } as Parameters<typeof runPoll>[0]);

let stateDir: string;
beforeEach(() => {
  mockRunIterate.mockReset();
  stateDir = mkdtempSync(join(tmpdir(), "shepherd-head-change-"));
  vi.stubEnv("PR_SHEPHERD_STATE_DIR", stateDir);
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(stateDir, { recursive: true, force: true });
});

describe("runPoll --until-terminal — head changed after the merge request", () => {
  it("returns the unchanged WAIT once, then polls through the same change", async () => {
    mockRunIterate.mockResolvedValueOnce(tick("wait", change));
    expect((await poll()).action).toBe("wait");
    expect(mockRunIterate).toHaveBeenCalledTimes(1);

    mockRunIterate.mockResolvedValueOnce(tick("wait", change)).mockResolvedValue(tick("cancel"));
    expect((await poll()).action).toBe("cancel");
  });

  it("returns again for another head", async () => {
    mockRunIterate.mockResolvedValueOnce(tick("wait", change));
    await poll();
    mockRunIterate.mockResolvedValueOnce(tick("wait", { ...change, currentHead: "new333" }));
    expect((await poll()).action).toBe("wait");
  });

  it("keeps polling an ordinary WAIT", async () => {
    mockRunIterate.mockResolvedValueOnce(tick("wait")).mockResolvedValue(tick("cancel"));
    expect((await poll()).action).toBe("cancel");
  });

  it("returns a fresh report, not the reused one", async () => {
    mockRunIterate
      .mockResolvedValueOnce(tick("wait", change, { fingerprintReused: true }))
      .mockResolvedValueOnce(tick("wait", change, { log: "WAIT: fresh" }));
    expect(await poll()).toMatchObject({ action: "wait", log: "WAIT: fresh" });
  });

  it("does not refresh a reused report once the change was returned", async () => {
    mockRunIterate.mockResolvedValueOnce(tick("wait", change));
    await poll();
    mockRunIterate.mockReset();
    mockRunIterate
      .mockResolvedValueOnce(tick("wait", change, { fingerprintReused: true }))
      .mockResolvedValue(tick("cancel"));
    expect((await poll()).action).toBe("cancel");
    expect(mockRunIterate).toHaveBeenCalledTimes(2);
  });

  it("keeps polling when the marker cannot be saved", async () => {
    const file = join(stateDir, "file");
    writeFileSync(file, "");
    vi.stubEnv("PR_SHEPHERD_STATE_DIR", file);
    mockRunIterate.mockResolvedValueOnce(tick("wait", change)).mockResolvedValue(tick("cancel"));
    expect((await poll()).action).toBe("cancel");
  });
});

describe("runPoll — new review work held while queued", () => {
  const held = { newHeldItems: [{ kind: "review", id: "PRR_1", author: "alice" }] };
  const recorded = () =>
    readHeldReviewIds({ owner: "acme", repo: "widgets", pr: 42 }).then((ids) => [...ids]);

  it("returns the unchanged WAIT under --until-terminal and records the item", async () => {
    mockRunIterate.mockResolvedValueOnce(tick("wait", undefined, held));
    expect((await poll()).action).toBe("wait");
    expect(mockRunIterate).toHaveBeenCalledTimes(1);
    expect(await recorded()).toEqual(["PRR_1"]);
  });

  it("records the item a bounded poll returns at its timeout", async () => {
    mockRunIterate.mockResolvedValue(tick("wait", undefined, held));
    expect((await poll(false)).action).toBe("wait");
    expect(await recorded()).toEqual(["PRR_1"]);
  });

  it("keeps polling when the record cannot be saved", async () => {
    const file = join(stateDir, "file");
    writeFileSync(file, "");
    vi.stubEnv("PR_SHEPHERD_STATE_DIR", file);
    mockRunIterate
      .mockResolvedValueOnce(tick("wait", undefined, held))
      .mockResolvedValue(tick("cancel"));
    expect((await poll()).action).toBe("cancel");
  });
});
