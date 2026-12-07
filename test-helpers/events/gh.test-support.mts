import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { GhChild } from "../../src/events/gh-output.mts";
import { createGhTransport } from "../../src/events/gh.mts";
import type { EventTransport, OwnerScope, WatchTarget } from "../../src/events/types.mts";

export class FakeChild extends EventEmitter implements GhChild {
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed: NodeJS.Signals[] = [];
  readonly args: readonly string[];
  constructor(args: readonly string[]) {
    super();
    this.args = args;
  }
  kill(signal?: NodeJS.Signals): boolean {
    this.killed.push(signal ?? "SIGTERM");
    return true;
  }
  attach(): void {
    this.stderr.write("Listening for events.\n");
    this.stderr.write(
      "Changes made before this point are not reported; read the current state now.\n",
    );
  }
  fail(message: string, code = 1): void {
    this.stderr.write(`${message}\n`);
    // Let the stderr line reach its listener before the exit, as a real pipe does.
    setImmediate(() => this.emit("exit", code));
  }
}

/** Let piped lines and queued exits reach the transport. */
export const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const open: EventTransport[] = [];

/** Close every transport `setup` made; call from `afterEach`. */
export function closeAll(): void {
  for (const transport of open.splice(0)) transport.close();
}

export function setup() {
  const children: FakeChild[] = [];
  const notes: string[] = [];
  const transport = createGhTransport({
    spawn: (args) => {
      const child = new FakeChild(args);
      children.push(child);
      return child;
    },
    note: (message) => notes.push(message),
  });
  open.push(transport);
  return { transport, children, notes, ready: (scopes: OwnerScope[]) => transport.ready!(scopes) };
}

export const scope = (...targets: WatchTarget[]): OwnerScope => ({
  owner: targets[0]!.repo.split("/")[0]!.toLowerCase(),
  repos: [...new Set(targets.map((target) => target.repo.toLowerCase()))],
  filters: [],
  targets,
});
export const widgets: WatchTarget = { repo: "acme/widgets", pr: 7 };
export const gadgets: WatchTarget = { repo: "acme/gadgets", pr: 8 };
export const other: WatchTarget = { repo: "other/repo", pr: 9 };

export const NOT_ENABLED =
  "event subscriptions are in preview and not enabled for this account: HTTP 403: Event subscriptions are not enabled for this account (https://api.github.com/event-subscriptions)";
export const LIMIT =
  "request rejected, or the subscription limit may have been reached: HTTP 422: Subscription limit exceeded (https://api.github.com/event-subscriptions)";
export const NOT_FOUND =
  "could not subscribe to https://github.com/other/repo/pull/9; the pull request was not found, or you cannot access it: resource not found: HTTP 404: Not Found (https://api.github.com/event-subscriptions)";
