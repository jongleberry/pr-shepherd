import { listSubscriptions, unsubscribe } from "./gh-subscriptions.mts";
import type { GhSpawn } from "./gh-output.mts";
import type { KeptSubscription } from "./types.mts";

/** How long `drain` waits for a cleanup list before the run goes on without it. */
const DRAIN_MS = 5_000;

/**
 * Which event subscriptions a run used, and the cleanup of those on PRs that ended. A listener
 * stopping never deletes anything: other agents reuse a subscription while its PR is open. Only
 * `finish` deletes, for a PR a tick found merged or closed.
 */
export function createSubscriptionLedger(spawn: GhSpawn) {
  /** The subscription each watched PR used, kept after its listener stops. */
  const used = new Map<string, KeptSubscription>();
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
    use(key: string, subscription: KeptSubscription): void {
      used.set(key, subscription);
    },
    kept: (): KeptSubscription[] => [...used.values()],
    /** Act once per PR, however often the PR is passed. */
    finish(key: string, repo: string, pr: number): void {
      if (finished.has(key)) return;
      finished.add(key);
      const known = used.get(key);
      used.delete(key);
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
