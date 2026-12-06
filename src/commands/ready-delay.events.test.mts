import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { join } from "node:path";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { runReadOnly } from "../execution-context.mts";
import { updateReadyDelay } from "./ready-delay.mts";

const OWNER = "test-owner";
const REPO = "test-repo";
const PR = 42;
const DELAY = 600;
const HEAD = { headSha: "head-a" };

let stateDir: string;

beforeEach(async () => {
  stateDir = await mkdtemp(join(tmpdir(), "shepherd-ready-event-test-"));
  process.env["PR_SHEPHERD_STATE_DIR"] = stateDir;
});

afterEach(async () => {
  delete process.env["PR_SHEPHERD_STATE_DIR"];
  await rm(stateDir, { recursive: true, force: true });
});

function markerPath(): string {
  return join(stateDir, OWNER, REPO, String(PR), "ready-since.txt");
}

async function writeMarker(content: string): Promise<void> {
  await mkdir(join(stateDir, OWNER, REPO, String(PR)), { recursive: true });
  await writeFile(markerPath(), content, "utf8");
}

function secondsAgo(seconds: number): number {
  return Math.floor(Date.now() / 1000) - seconds;
}

describe("updateReadyDelay with lastEventAtUnix", () => {
  const remainingWith = async (lastEventAtUnix: number | undefined) =>
    (
      await updateReadyDelay(PR, true, DELAY, OWNER, REPO, {
        ...HEAD,
        ...(lastEventAtUnix !== undefined && { lastEventAtUnix }),
      })
    ).remainingSeconds;

  it("is elapsed on the first clean sweep when the last event is older than the delay", async () => {
    const state = await updateReadyDelay(PR, true, DELAY, OWNER, REPO, {
      ...HEAD,
      lastEventAtUnix: secondsAgo(DELAY + 60),
    });
    expect(state).toEqual({ isReady: true, shouldCancel: true, remainingSeconds: 0 });
    expect(await readFile(markerPath(), "utf8")).toMatch(/^\d+ head-a$/);
  });

  it("counts the remainder from the last event, not from the marker", async () => {
    await writeMarker(`${secondsAgo(5)} head-a`);
    const remaining = await remainingWith(secondsAgo(DELAY - 100));
    expect(remaining).toBeGreaterThanOrEqual(98);
    expect(remaining).toBeLessThanOrEqual(100);
  });

  it("restarts from a newer event even when the marker is older", async () => {
    await writeMarker(`${secondsAgo(DELAY + 5)} head-a`);
    const remaining = await remainingWith(secondsAgo(10));
    expect(remaining).toBeGreaterThanOrEqual(DELAY - 11);
    expect(remaining).toBeLessThanOrEqual(DELAY - 9);
  });

  it("clamps a future event to now", async () => {
    expect(await remainingWith(secondsAgo(-3600))).toBe(DELAY);
  });

  it("falls back to the marker without an event time", async () => {
    await writeMarker(`${secondsAgo(DELAY + 5)} head-a`);
    expect(await remainingWith(undefined)).toBe(0);
  });

  it("on the marker fallback, restarts from a known event newer than the marker", async () => {
    // A CI rerun finished 30s ago while another event class was unknown: the expired marker
    // alone would end the delay now.
    await writeMarker(`${secondsAgo(DELAY + 5)} head-a`);
    const floored = await updateReadyDelay(PR, true, DELAY, OWNER, REPO, {
      ...HEAD,
      knownEventFloorUnix: secondsAgo(30),
    });
    expect(floored.remainingSeconds).toBeGreaterThanOrEqual(DELAY - 31);
    const older = await updateReadyDelay(PR, true, DELAY, OWNER, REPO, {
      ...HEAD,
      knownEventFloorUnix: secondsAgo(DELAY * 2),
    });
    expect(older.shouldCancel).toBe(true);
  });

  it("still resets on not ready and honors alreadyElapsed", async () => {
    await writeMarker(`${secondsAgo(5)} head-a`);
    const reset = await updateReadyDelay(PR, false, DELAY, OWNER, REPO, {
      ...HEAD,
      lastEventAtUnix: secondsAgo(1),
    });
    expect(reset).toEqual({ isReady: false, shouldCancel: false, remainingSeconds: DELAY });
    await expect(access(markerPath())).rejects.toThrow();
    const elapsed = await updateReadyDelay(PR, true, DELAY, OWNER, REPO, {
      ...HEAD,
      alreadyElapsed: true,
      lastEventAtUnix: secondsAgo(1),
    });
    expect(elapsed.shouldCancel).toBe(true);
  });

  it("anchors a read-only read to the last event when a marker exists", async () => {
    const content = `${secondsAgo(5)} head-a`;
    await writeMarker(content);
    const state = await runReadOnly(() =>
      updateReadyDelay(PR, true, DELAY, OWNER, REPO, {
        ...HEAD,
        lastEventAtUnix: secondsAgo(DELAY + 5),
      }),
    );
    expect(state).toEqual({ isReady: true, shouldCancel: true, remainingSeconds: 0 });
    expect(await readFile(markerPath(), "utf8")).toBe(content);
  });

  it("anchors a read-only sweep to a known event before any marker exists", async () => {
    const state = await runReadOnly(() =>
      updateReadyDelay(PR, true, DELAY, OWNER, REPO, { ...HEAD, lastEventAtUnix: secondsAgo(30) }),
    );
    expect(state).toEqual({ isReady: true, shouldCancel: false, remainingSeconds: DELAY - 30 });
    await expect(access(markerPath())).rejects.toThrow();
  });
});
