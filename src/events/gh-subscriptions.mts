import { GH_EVENT_TYPES, onLines, reasonOf, type GhSpawn } from "./gh-output.mts";

/** A short `gh` command that has not finished by now is hung: it is killed and counts as failed. */
const GH_COMMAND_TIMEOUT_MS = 60_000;

/** Enough to see every subscription an account can hold. */
const LIST_LIMIT = 1000;

interface GhRun {
  code: number | null;
  stdout: string;
  stderr: string[];
  /** Set when `gh` could not be started at all. */
  startError?: string;
  /** Set when `gh` was killed for not finishing in time. */
  timedOut?: true;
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
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      resolve({
        code: null,
        stdout: "",
        stderr: [`gh did not finish within ${GH_COMMAND_TIMEOUT_MS / 1000} seconds`],
        timedOut: true,
      });
    }, GH_COMMAND_TIMEOUT_MS);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => (stdout += chunk));
    onLines(child.stderr, (line) => stderr.push(line));
    child.on("error", (error) => {
      clearTimeout(timer);
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      resolve({
        code: null,
        stdout,
        stderr,
        startError: missing ? "gh is not installed" : `could not start gh (${error.message})`,
      });
    });
    // `close`, not `exit`: only `close` comes after the last stdout chunk has been read.
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** `account` turns the source off for the run; `transient` is a one-off, like a 5xx. */
export interface SubscriptionFailure {
  failure: string;
  account?: true;
  transient?: true;
}

/** `created` is set when this lookup created the subscription rather than reusing one. */
export type Subscription = { id: string; created?: true } | SubscriptionFailure;

export interface SubscriptionRow {
  id: string;
  resourceUrl: string;
  eventTypes: string[];
}

function failureOf(run: GhRun): SubscriptionFailure {
  if (run.startError !== undefined) return { failure: run.startError, account: true };
  if (run.timedOut) return { failure: reasonOf(run.stderr, run.code), transient: true };
  return { failure: reasonOf(run.stderr, run.code) };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const sameTypes = (types: readonly string[]): boolean =>
  types.length === GH_EVENT_TYPES.length && GH_EVENT_TYPES.every((type) => types.includes(type));

/** Every subscription the account holds, or why they could not be listed. */
export async function listSubscriptions(
  spawn: GhSpawn,
): Promise<{ rows: SubscriptionRow[] } | SubscriptionFailure> {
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
  const parsed = parseJson(listed.stdout);
  if (!Array.isArray(parsed)) return { failure: "gh event subscription list printed no JSON list" };
  const rows = parsed.flatMap((row: Partial<Record<keyof SubscriptionRow, unknown>> | null) =>
    typeof row?.id === "string" && typeof row.resourceUrl === "string"
      ? [
          {
            id: row.id,
            resourceUrl: row.resourceUrl,
            eventTypes: Array.isArray(row.eventTypes)
              ? row.eventTypes.filter((type): type is string => typeof type === "string")
              : [],
          },
        ]
      : [],
  );
  return { rows };
}

/**
 * The subscription to listen on for this PR. One that already exists for the same PR and event
 * types is reused; otherwise this creates one. Neither is deleted when the watch ends: another
 * listener may be on it, and it is deleted only once the PR is merged or closed. `cancelled` is
 * checked before creating, so a watch that ended while listing creates nothing.
 */
export async function subscribe(
  spawn: GhSpawn,
  resource: string,
  cancelled: () => boolean,
): Promise<Subscription> {
  const listed = await listSubscriptions(spawn);
  if ("failure" in listed) return listed;
  const existing = listed.rows.find(
    (row) => row.resourceUrl === resource && sameTypes(row.eventTypes),
  );
  if (existing) return { id: existing.id };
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
  return { id, created: true };
}

/** Delete a subscription without waiting for it. */
export function unsubscribe(spawn: GhSpawn, id: string): void {
  try {
    const child = spawn(["event", "subscription", "delete", id], { detached: true });
    child.on("error", () => {});
    child.unref?.();
  } catch {
    // The subscription expires on its own within 24 hours.
  }
}

/** Delete a subscription and wait for gh; false when gh could not delete it. */
export async function deleteSubscription(spawn: GhSpawn, id: string): Promise<boolean> {
  const run = await runGh(spawn, ["event", "subscription", "delete", id]);
  return run.code === 0;
}
