import {
  AuthError,
  NotLoggedInError,
  OutOfScopeError,
  RelayError,
  UnauthorizedError,
  resolveSource,
  waitForEvents,
  type EventSourceConfig,
} from "hook-harness/client";
import { EXIT, ShepherdError } from "../exit-codes.mts";
import { githubFetch } from "../github/github-fetch.mts";
import type { EventFilter, EventTransport, OwnerScope, TransportResult } from "./types.mts";

const RELAY_POLL_MS = 15_000;
/** Per-request bound for a relay (proxy-aware `githubFetch`); a `serve` is a stream, so unbounded. */
const RELAY_REQUEST_TIMEOUT_MS = 10_000;

const SETUP_HINT =
  "run `npx -y hook-harness@0.9 token create --repos 'owner/*' --label pr-shepherd --login`, " +
  "or run `hook-harness login`, or set HOOK_HARNESS_URL and HOOK_HARNESS_TOKEN, or set " +
  "HOOK_HARNESS_SOURCE to a `hook-harness serve` URL";

async function resolve(): Promise<EventSourceConfig> {
  try {
    return await resolveSource();
  } catch (error) {
    if (error instanceof NotLoggedInError) {
      throw new ShepherdError(
        `events.source is hook-harness but no hook-harness login was found: ${SETUP_HINT}.`,
        EXIT.CONFIG,
      );
    }
    if (error instanceof TypeError) {
      throw new ShepherdError(
        `events.source is hook-harness but its source is unusable: ${error.message}`,
        EXIT.CONFIG,
      );
    }
    throw error;
  }
}

/**
 * The HTTP status an error carries. A relay's errors expose `status`; a `serve` raises the base
 * `AuthError` with the status only in its message (`serve rejected the token (HTTP 401)`).
 */
function statusOf(error: unknown): number | undefined {
  if (
    error instanceof RelayError ||
    error instanceof UnauthorizedError ||
    error instanceof OutOfScopeError
  ) {
    return error.status;
  }
  if (error instanceof AuthError) {
    const status = /\(HTTP (\d{3})\)/.exec(error.message)?.[1];
    return status === undefined ? undefined : Number(status);
  }
  return undefined;
}

function unionFilters(scopes: readonly OwnerScope[]): EventFilter[] {
  const seen = new Map<string, EventFilter>();
  for (const filter of scopes.flatMap((scope) => scope.filters)) {
    seen.set(JSON.stringify(filter), filter);
  }
  return [...seen.values()];
}

/**
 * Wakes on hook-harness events through `hook-harness/client`'s `waitForEvents`. It resolves the
 * source with hook-harness's own precedence and throws a config error when none resolves. Each
 * poll blocks up to `waitMs`; the first transient error ends it as `unhealthy`, so the waiter
 * falls back to the plain interval. The returned cursor carries over; `since` covers owners
 * that join later.
 */
export async function createHookHarnessTransport(startMs: number): Promise<EventTransport> {
  const source = await resolve();
  /**
   * A relay refusing one owner (401/403) ends the whole wait at once, so the refusal is reported
   * after one request round instead of when the wait times out. `refused` keeps it past the abort.
   */
  const fetchFor = (controller: AbortController, refused: Map<string, number>): typeof fetch => {
    if (source.kind === "serve") return (input, init) => globalThis.fetch(input, init);
    return async (input, init) => {
      const url = input instanceof Request ? input.url : input;
      const response = await githubFetch(url, init, RELAY_REQUEST_TIMEOUT_MS);
      if (response.status === 401 || response.status === 403) {
        refused.set(String(new URL(url).searchParams.get("owner")), response.status);
        controller.abort();
      }
      return response;
    };
  };
  const refusal = (status: number | undefined): string =>
    status === undefined
      ? `${source.kind} refused the token`
      : `${source.kind} answered HTTP ${status}`;
  let cursor: string | undefined;
  let closed = false;
  let inFlight: AbortController | undefined;

  return {
    async poll(scopes, waitMs): Promise<TransportResult> {
      const controller = new AbortController();
      inFlight = controller;
      let transient: Error | undefined;
      const refused = new Map<string, number>();
      const repos = [...new Set(scopes.flatMap((scope) => scope.repos))];
      // A serve applies `filters` locally too and cannot express merge-queue refs, so it gets none.
      const filters = source.kind === "serve" ? [] : unionFilters(scopes);
      try {
        const result = await waitForEvents({
          source,
          owner: scopes.map((scope) => scope.owner),
          ...(repos.length > 0 && { repos }),
          ...(filters.length > 0 && { filters }),
          ...(cursor !== undefined && { after: cursor }),
          since: new Date(startMs),
          timeoutMs: waitMs,
          settleMs: 0,
          intervalMs: RELAY_POLL_MS,
          payload: false,
          signal: controller.signal,
          fetch: fetchFor(controller, refused),
          onError(error) {
            transient = error;
            controller.abort();
          },
        });
        cursor = result.cursor;
        const poll: TransportResult = { events: result.events };
        if (result.gap)
          poll.unhealthy = `${source.kind} reported a gap (cursor older than retention)`;
        if (result.uncovered.length > 0) {
          poll.uncovered = result.uncovered.map(({ owner, error }) => ({
            owner,
            reason: refusal(statusOf(error)),
          }));
        }
        return poll;
      } catch (error) {
        if (closed) return { events: [] };
        if (refused.size > 0) {
          const uncovered = [...refused].map(([owner, status]) => ({
            owner,
            reason: refusal(status),
          }));
          return { events: [], uncovered };
        }
        const cause = transient ?? (error instanceof Error ? error : undefined);
        const status = statusOf(cause);
        const detail = `${cause?.name ?? "error"}${status === undefined ? "" : `, HTTP ${status}`}`;
        return { events: [], unhealthy: `${source.kind} request failed (${detail})` };
      } finally {
        inFlight = undefined;
      }
    },
    close() {
      closed = true;
      inFlight?.abort();
    },
  };
}
