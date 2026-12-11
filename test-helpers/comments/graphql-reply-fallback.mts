import { beforeEach, vi } from "vitest";
import { sendRepliesThroughRest } from "../../src/comments/rest-first-replies.mts";

/**
 * Replies go through REST first, and through GraphQL only for a thread REST cannot address
 * (issue 967). These helpers send replies through that GraphQL fallback, to test it. The test
 * file must call `vi.mock("<path to>/rest-first-replies.mts", { spy: true })` itself.
 */
const fallBack: typeof sendRepliesThroughRest = async (_context, replyIds) => ({
  graphqlIds: replyIds,
  stopped: false,
});

/** Send the next call's replies through the GraphQL fallback. */
export function viaGraphqlFallback<T>(run: () => Promise<T>): Promise<T> {
  vi.mocked(sendRepliesThroughRest).mockImplementationOnce(fallBack);
  return run();
}

/** Send every reply in the file's tests through the GraphQL fallback. */
export function repliesViaGraphqlFallback(): void {
  beforeEach(() => {
    vi.mocked(sendRepliesThroughRest).mockImplementation(fallBack);
  });
}
