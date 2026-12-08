import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { GH_EVENT_TYPES, type GhChild } from "../../src/events/gh-output.mts";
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
  unref(): void {}
  attach(): void {
    this.stderr.write("Listening for events.\n");
    this.stderr.write(
      "Changes made before this point are not reported; read the current state now.\n",
    );
  }
  /** As a real pipe can, deliver the output after `exit` and before `close`. */
  succeed(stdout: string): void {
    this.end(0, () => this.stdout.write(stdout));
  }
  fail(message: string, code = 1): void {
    this.end(code, () => this.stderr.write(`${message}\n`));
  }
  private end(code: number, write: () => void): void {
    this.emit("exit", code);
    setImmediate(() => {
      write();
      setImmediate(() => this.emit("close", code));
    });
  }
}

/** Let piped lines and queued exits reach the transport. */
export const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Let the list, create, and listen steps of a new listener all run. */
export async function settled(): Promise<void> {
  for (let turn = 0; turn < 12; turn += 1) await flush();
}

const open: EventTransport[] = [];

/** Close every transport `setup` made; call from `afterEach`. */
export function closeAll(): void {
  for (const transport of open.splice(0)) transport.close();
}

export const resourceOf = ({ repo, pr }: WatchTarget): string =>
  `https://github.com/${repo}/pull/${pr}`;

interface FakeGh {
  /** Subscriptions `gh event subscription list` reports. */
  existing?: Array<{ id: string; resourceUrl: string; eventTypes: readonly string[] }>;
  /** stderr for a `create` that fails, by resource URL. */
  createFails?: Record<string, string>;
  /** Every `gh` start fails as if `gh` were not installed. */
  missing?: boolean;
  /** Keep each `list` running in `pending` until the test answers it. */
  holdList?: boolean;
  /** Keep each successful `create` running in `pending` until the test answers it. */
  holdCreate?: boolean;
  /** What `list` prints instead of the `existing` JSON. */
  listOutput?: string;
  /** `spawn` throws for this `gh event` subcommand (`listen`, or `subscription` for list/create). */
  throwOn?: "listen" | "subscription";
}

/**
 * A transport over a fake `gh`. `children` holds only the `listen` children, in start order;
 * `created` and `deleted` are subscription ids. A created subscription's id is `sub_<pr>`.
 */
export function setup(fake: FakeGh = {}) {
  const children: FakeChild[] = [];
  const pending: FakeChild[] = [];
  const created: string[] = [];
  const deleted: string[] = [];
  /** Ids deleted with a detached `gh`, which the run does not wait for. */
  const detached: string[] = [];
  const notes: string[] = [];
  const transport = createGhTransport({
    spawn: (args, options) => {
      if (fake.throwOn === args[1]) throw new Error("spawn EAGAIN");
      const child = new FakeChild(args);
      const error = Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" });
      if (fake.missing) setImmediate(() => child.emit("error", error));
      else if (args[1] === "listen") children.push(child);
      else if (args[2] === "list" && fake.holdList) pending.push(child);
      else if (args[2] === "list") {
        child.succeed(fake.listOutput ?? JSON.stringify(fake.existing ?? []));
      } else if (args[2] === "delete") {
        deleted.push(args[3]!);
        if (options?.detached) detached.push(args[3]!);
        child.succeed("");
      } else if (args[2] === "create") {
        const resource = args[args.indexOf("--resource") + 1]!;
        const failure = fake.createFails?.[resource];
        if (failure) child.fail(failure);
        else {
          const id = `sub_${resource.split("/").at(-1)}`;
          created.push(id);
          if (fake.holdCreate) pending.push(child);
          else child.succeed(JSON.stringify({ id }));
        }
      }
      return child;
    },
    note: (message) => notes.push(message),
  });
  open.push(transport);
  return {
    transport,
    children,
    pending,
    created,
    deleted,
    detached,
    notes,
    ready: (scopes: OwnerScope[]) => transport.ready!(scopes),
  };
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

export const subscriptionFor = (
  target: WatchTarget,
  id: string,
  types: readonly string[] = GH_EVENT_TYPES,
) => ({
  id,
  resourceUrl: resourceOf(target),
  eventTypes: [...types].reverse(),
});

export const NOT_ENABLED =
  "event subscriptions are in preview and not enabled for this account: HTTP 403: Event subscriptions are not enabled for this account (https://api.github.com/event-subscriptions)";
export const LIMIT =
  "request rejected, or the subscription limit may have been reached: HTTP 422: Subscription limit exceeded (https://api.github.com/event-subscriptions)";
export const NOT_FOUND =
  "could not subscribe to https://github.com/other/repo/pull/9; the pull request was not found, or you cannot access it: resource not found: HTTP 404: Not Found (https://api.github.com/event-subscriptions)";
