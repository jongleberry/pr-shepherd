import type { EventSubscription } from "../types/event-subscription.mts";

/** One line per subscription a poll left in place for a PR that is still open. */
export function formatEventSubscriptionLines(
  subscriptions: readonly EventSubscription[] | undefined,
): string[] {
  return (subscriptions ?? []).map(
    ({ pr, id }) => `**events** gh subscription \`${id}\` for #${pr} kept (PR open)`,
  );
}
