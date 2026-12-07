import type { EventEnvelope, WatchTarget } from "./types.mts";

/** The `gh event listen` event types that can change what a tick sees for a PR. */
export const GH_EVENT_TYPES = [
  "com.github.pull_request.review.submitted.v1",
  "com.github.pull_request.state.changed.v1",
  "com.github.pull_request.head.changed.v1",
  "com.github.pull_request.merge_conflict.v1",
  "com.github.pull_request.check_suite.status.changed.v1",
] as const;

/** gh prints this to stderr each time the stream attaches, including after a reconnect. */
export const ATTACHED = /^Listening for events\b/;
const MAX_REASON_CHARS = 300;

/** The slice of a `ChildProcess` the transport uses, so tests can drive a fake. */
export interface GhChild {
  stdout: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "close", listener: (code: number | null) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
  unref?(): void;
}

/** `detached` lets the child outlive this process, for a cleanup started as it exits. */
export type GhSpawn = (args: readonly string[], options?: { detached?: boolean }) => GhChild;

/** One failed listener: `account` failures disable the source for the run. */
export type Failure =
  | { kind: "unhealthy"; reason: string }
  | { kind: "owner"; owner: string; reason: string }
  | { kind: "account"; reason: string };

/** Split a stream into lines; the last partial line waits for the next chunk. */
export function onLines(
  stream: NodeJS.ReadableStream | null,
  handle: (line: string) => void,
): void {
  let rest = "";
  stream?.setEncoding("utf8");
  stream?.on("data", (chunk: string) => {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) if (line.trim() !== "") handle(line.trim());
  });
}

/** gh's own words, preferring the line that carries the HTTP status. */
export function reasonOf(lines: readonly string[], code: number | null): string {
  const line = lines.find((text) => /HTTP \d{3}/.test(text)) ?? lines.at(-1);
  const reason = line ?? `gh event listen exited with code ${code ?? "unknown"}`;
  return reason.length > MAX_REASON_CHARS ? `${reason.slice(0, MAX_REASON_CHARS)}…` : reason;
}

/**
 * How a listener that exited before it attached failed. A 5xx, a timeout (408) or a rate limit
 * (429) is transient; a PR the account
 * cannot read (404) leaves only that owner uncovered. Anything else (event subscriptions not
 * enabled for the account (403), the subscription limit (422), no `gh` login, a `gh` without the
 * `event` command) would fail the same way for every PR, so the source is off for the run.
 */
export function classify(owner: string, reason: string): Failure {
  if (/HTTP (5\d\d|408|429)\b/.test(reason)) return { kind: "unhealthy", reason };
  if (/HTTP 404/.test(reason)) return { kind: "owner", owner, reason };
  return { kind: "account", reason };
}

export function envelopeOf(line: string, target: WatchTarget, key: string): EventEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    parsed = null;
  }
  const value = (parsed !== null && typeof parsed === "object" ? parsed : {}) as Record<
    string,
    unknown
  >;
  return {
    // A repeated delivery carries the same id, so the waiter drops it.
    id: typeof value["id"] === "string" ? `gh:${value["id"]}` : `gh:${key}:${line}`,
    event: typeof value["type"] === "string" ? value["type"] : "gh-event",
    action: null,
    repo: target.repo,
    prs: [target.pr],
    headSha: null,
    headRef: null,
    baseRef: null,
  };
}

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * Run `stop` when the process exits or takes a signal; a signal then re-raises itself, as the
 * watch lock does. Returns the function that removes the hooks.
 */
export function onProcessEnd(stop: () => void): () => void {
  const onSignal = (signal: NodeJS.Signals): void => {
    stop();
    process.kill(process.pid, signal);
  };
  process.on("exit", stop);
  for (const signal of SIGNALS) process.once(signal, onSignal);
  return () => {
    process.off("exit", stop);
    for (const signal of SIGNALS) process.off(signal, onSignal);
  };
}
