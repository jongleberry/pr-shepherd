/** The envelope fields pr-shepherd reads. Events are wake signals; payloads are never used. */
export interface EventEnvelope {
  id: string;
  event: string;
  action?: string | null;
  repo: string | null;
  prs: number[];
  headSha: string | null;
  headRef: string | null;
  baseRef: string | null;
}

/** One watched PR. `headSha` and `headRef` are omitted when the tick never read them. */
export interface WatchTarget {
  repo: string;
  pr: number;
  headSha?: string;
  headRef?: string;
  baseRef?: string;
}

/** Relay-side bandwidth hint; the waiter always matches locally too. */
export type EventFilter =
  | { pr: number[] }
  | { sha: string[] }
  | { ref: string[] }
  | { event: string[]; branch: string[] };

export interface OwnerScope {
  owner: string;
  repos: string[];
  filters: EventFilter[];
  /** The owner's watched PRs, for a source that subscribes per PR. */
  targets: WatchTarget[];
}

export interface TransportResult {
  events: EventEnvelope[];
  /** A one-time note for the verbose progress and debug log. */
  notice?: string;
  /** The source could not be trusted this poll (5xx, network, gap, malformed). */
  unhealthy?: string;
  /** Owners the token cannot read; they stay uncovered for the rest of the run. */
  uncovered?: Array<{ owner: string; reason: string }>;
}

/** A subscription a run used for a PR and left in place. */
export interface KeptSubscription {
  repo: string;
  pr: number;
  id: string;
}

export interface EventTransport {
  /** Pause the waiter leaves between polls; 0 when `poll` blocks on its own. */
  intervalMs: number;
  /**
   * Prepare a wait for these scopes, starting whatever it needs. False while the transport cannot
   * see their events yet, so the caller sleeps the plain interval instead. Omitted means ready.
   */
  ready?(scopes: OwnerScope[]): boolean;
  /** Fetch new events; a blocking transport waits up to `waitMs` for one. */
  poll(scopes: OwnerScope[], waitMs: number): Promise<TransportResult>;
  /** These PRs are merged or closed: delete the event subscriptions that exist for them. */
  finish?(targets: readonly WatchTarget[]): void;
  /** Subscriptions this run used and left in place; the PRs they belong to are still open. */
  kept?(): KeptSubscription[];
  /** Resolve once `finish` cleanups that need a running `gh` are done, bounded. Call before `close`. */
  drain?(): Promise<void>;
  close(): void;
}

/** Injectable I/O so the waiter is testable without a clock. */
export interface EventDeps {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}
