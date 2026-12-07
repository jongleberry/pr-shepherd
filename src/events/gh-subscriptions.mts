import { GH_EVENT_TYPES, onLines, reasonOf, type GhSpawn } from "./gh-output.mts";

/** Enough to see every subscription an account can hold; a full page means some may be unseen. */
const LIST_LIMIT = 1000;

interface GhRun {
  code: number | null;
  stdout: string;
  stderr: string[];
  /** Set when `gh` could not be started at all. */
  startError?: string;
}

/** Run one short `gh` command to completion, collecting its output. */
function runGh(spawn: GhSpawn, args: readonly string[]): Promise<GhRun> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(args);
    } catch (error) {
      const message = error instanceof Error ? error.message : "error";
      resolve({
        code: null,
        stdout: "",
        stderr: [],
        startError: `could not start gh (${message})`,
      });
      return;
    }
    let stdout = "";
    const stderr: string[] = [];
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => (stdout += chunk));
    onLines(child.stderr, (line) => stderr.push(line));
    child.on("error", (error) => {
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      resolve({
        code: null,
        stdout,
        stderr,
        startError: missing ? "gh is not installed" : `could not start gh (${error.message})`,
      });
    });
    // `close` would wait for piped streams; give their last chunk a turn before resolving.
    child.on("exit", (code) => setImmediate(() => resolve({ code, stdout, stderr })));
  });
}

export type Subscription = { id: string; owned: boolean } | { failure: string; account?: true };

function failureOf(run: GhRun): Subscription {
  if (run.startError !== undefined) return { failure: run.startError, account: true };
  return { failure: reasonOf(run.stderr, run.code) };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const sameTypes = (types: unknown): boolean =>
  Array.isArray(types) &&
  types.length === GH_EVENT_TYPES.length &&
  GH_EVENT_TYPES.every((type) => types.includes(type));

/**
 * The subscription to listen on for this PR. One that already exists for the same PR and event
 * types is reused and never deleted here: another listener may be on it. Otherwise this creates
 * one and owns it, so `unsubscribe` frees its place under the account's limit when the watch
 * ends. When the account holds too many subscriptions to list them all, a created one may be an
 * unseen existing one (creation is idempotent), so it is not owned either. `cancelled` is checked
 * before creating, so a watch that ended while listing creates nothing.
 */
export async function subscribe(
  spawn: GhSpawn,
  resource: string,
  cancelled: () => boolean,
): Promise<Subscription> {
  const listed = await runGh(spawn, [
    "event",
    "subscription",
    "list",
    "--limit",
    String(LIST_LIMIT),
    "--json",
    "id,resourceUrl,eventTypes",
  ]);
  if (listed.code !== 0) return failureOf(listed);
  const rows = parseJson(listed.stdout);
  if (!Array.isArray(rows)) return { failure: "gh event subscription list printed no JSON list" };
  const existing = rows.find(
    (row: { id?: unknown; resourceUrl?: unknown; eventTypes?: unknown }) =>
      typeof row?.id === "string" && row.resourceUrl === resource && sameTypes(row.eventTypes),
  ) as { id: string } | undefined;
  if (existing) return { id: existing.id, owned: false };
  // The watch ended while listing: creating one now would only be deleted again.
  if (cancelled()) return { failure: "cancelled" };
  const created = await runGh(spawn, [
    "event",
    "subscription",
    "create",
    "--resource",
    resource,
    "--event",
    GH_EVENT_TYPES.join(","),
    "--json",
    "id",
  ]);
  if (created.code !== 0) return failureOf(created);
  const id = (parseJson(created.stdout) as { id?: unknown } | undefined)?.id;
  if (typeof id !== "string") return { failure: "gh event subscription create printed no id" };
  const complete = rows.length < LIST_LIMIT;
  const seen = rows.some((row: { id?: unknown }) => row?.id === id);
  return { id, owned: complete && !seen };
}

/** Delete a subscription this run created. Fire and forget: it also runs as the process exits. */
export function unsubscribe(spawn: GhSpawn, id: string): void {
  try {
    const child = spawn(["event", "subscription", "delete", id], { detached: true });
    child.on("error", () => {});
    child.unref?.();
  } catch {
    // The subscription expires on its own within 24 hours.
  }
}
