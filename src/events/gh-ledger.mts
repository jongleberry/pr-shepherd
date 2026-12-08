import { listSubscriptions, unsubscribe } from "./gh-subscriptions.mts";
import type { GhSpawn } from "./gh-output.mts";
import type { EventSubscription } from "../types/event-subscription.mts";

/** How long `drain` waits for a cleanup list before the run goes on without it. */
const DRAIN_MS = 5_000;

/**
 * Which event subscriptions a run used, and the cleanup of those on PRs that ended. A listener
 * stopping never deletes anything: other agents reuse a subscription while its PR is open. Only
 * `finish` deletes, for a PR a tick found merged or closed.
 */
export function createSubscriptionLedger(spawn: GhSpawn) {
  /** The subscription each watched PR used, kept after its listener stops. */
  const used = new Map<string, EventSubscription>();
  /** PRs already cleaned up, until one is watched again. */
  const finished = new Set<string>();
  const cleanups = new Set<Promise<void>>();

  /**
   * No id is known for this PR: delete every subscription on it that the account holds. A PR
   * watched again while the list was pending is open, so its subscriptions are left alone. URLs
   * compare case-insensitively, since the CLI spelling of the repository can differ from gh's.
   */
  async function deleteAllOn(key: string, resource: string): Promise<void> {
    const listed = await listSubscriptions(spawn);
    if ("failure" in listed || !finished.has(key)) return;
    const wanted = resource.toLowerCase();
    for (const row of listed.rows) {
      if (row.resourceUrl.toLowerCase() === wanted) unsubscribe(spawn, row.id);
    }
  }

  return {
    /** A listener is (re)starting for this PR: it is open, so it is never cleaned up. */
    watch: (key: string): void => void finished.delete(key),
    /**
     * Record the subscription a listener found for this PR. False when the PR already ended
     * while the lookup was in flight: nothing is recorded, and the caller starts no listener.
     * `finish` has listed and deleted by then, so a subscription this lookup created is deleted
     * here when `deleteCreated` (it created one, and the source may still delete); one it reused
     * was already deleted by that cleanup.
     */
    use(key: string, subscription: EventSubscription, deleteCreated: boolean): boolean {
      if (finished.has(key)) {
        if (deleteCreated) unsubscribe(spawn, subscription.id);
        return false;
      }
      used.set(key, subscription);
      return true;
    },
    kept: (): EventSubscription[] => [...used.values()],
    /**
     * Act once per PR, however often the PR is passed. The PR's end is always recorded, so it is
     * never reported kept; `canDelete` is false once the source is off or closed, and only
     * then is the deletion skipped.
     */
    finish(key: string, repo: string, pr: number, canDelete: boolean): void {
      if (finished.has(key)) return;
      finished.add(key);
      const known = used.get(key);
      used.delete(key);
      if (!canDelete) return;
      if (known) {
        unsubscribe(spawn, known.id);
        return;
      }
      const cleanup: Promise<void> = deleteAllOn(
        key,
        `https://github.com/${repo}/pull/${pr}`,
      ).finally(() => cleanups.delete(cleanup));
      cleanups.add(cleanup);
    },
    async drain(): Promise<void> {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        Promise.all(cleanups),
        new Promise<void>((resolve) => (timer = setTimeout(resolve, DRAIN_MS))),
      ]);
      clearTimeout(timer);
    },
  };
}
