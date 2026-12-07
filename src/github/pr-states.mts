import { graphql } from "./client.mts";
import { GitHubRequestError } from "./errors.mts";
import { rateLimitKind } from "./rate-limit-kind.mts";
import { rest } from "./rest-http.mts";
import { githubOperation } from "./transport.mts";

export interface PrRef {
  owner: string;
  repo: string;
  pr: number;
}

export type PrState = "OPEN" | "CLOSED" | "MERGED";

const CHUNK = 40;

/** The key a state is returned under; owner and repo compare case-insensitively. */
export const prKey = ({ owner, repo, pr }: PrRef): string =>
  `${owner.toLowerCase()}/${repo.toLowerCase()}#${pr}`;

const asState = (value: unknown): PrState | undefined =>
  value === "OPEN" || value === "CLOSED" || value === "MERGED" ? value : undefined;

type StatesResponse = { repository?: Record<string, { state?: string } | null> | null };

/**
 * One query per repository, with `owner` and `name` variables, so credential selection sees the
 * repository it reads: a GitHub App covering it is used there, and the user's token elsewhere.
 */
async function graphqlStates(refs: readonly PrRef[]): Promise<Map<string, PrState>> {
  const states = new Map<string, PrState>();
  const byRepo = Map.groupBy(refs, ({ owner, repo }) => `${owner}/${repo}`.toLowerCase());
  for (const group of byRepo.values()) {
    const { owner, repo } = group[0]!;
    for (let start = 0; start < group.length; start += CHUNK) {
      const chunk = group.slice(start, start + CHUNK);
      const declarations = chunk.map((_, i) => `$p${i}: Int!`);
      const fields = chunk.map((_, i) => `s${i}: pullRequest(number: $p${i}) { state }`);
      const vars = {
        owner,
        name: repo,
        ...Object.fromEntries(chunk.map(({ pr }, i) => [`p${i}`, pr])),
      };
      // An inaccessible repository or PR comes back null with a partial error: left unread.
      const { data } = await graphql<StatesResponse>(
        `query($owner: String!, $name: String!, ${declarations.join(", ")}) { repository(owner: $owner, name: $name) { ${fields.join(" ")} } }`,
        vars,
        { allowPartialData: true },
      );
      chunk.forEach((ref, i) => {
        const state = asState(data.repository?.[`s${i}`]?.state);
        if (state) states.set(prKey(ref), state);
      });
    }
  }
  return states;
}

function isNotVisible(error: unknown): boolean {
  if (!(error instanceof GitHubRequestError)) return false;
  if (error.status === 404) return true;
  return (
    error.status === 403 &&
    rateLimitKind({
      status: error.status,
      message: error.message,
      ...(error.responseMessage !== undefined && { responseMessage: error.responseMessage }),
      ...(error.rateLimit && { rateLimit: error.rateLimit }),
      ...(error.retryAfterSeconds !== undefined && { retryAfterSeconds: error.retryAfterSeconds }),
    }) === null
  );
}

async function restStates(refs: readonly PrRef[]): Promise<Map<string, PrState>> {
  const states = new Map<string, PrState>();
  for (const ref of refs) {
    const path = `/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/pulls/${ref.pr}`;
    try {
      const pull = await rest<{ state?: string; merged_at?: string | null }>("GET", path);
      const state = pull.merged_at ? "MERGED" : asState(pull.state?.toUpperCase());
      if (state) states.set(prKey(ref), state);
    } catch (error) {
      // A PR this account cannot see stays unknown, so its subscriptions are kept. Anything
      // else (bad credentials, a throttle, a server or network failure) ends the read.
      if (!isNotVisible(error)) throw error;
    }
  }
  return states;
}

/** State of each PR, by `prKey`; a PR GitHub cannot show to this account is absent. */
export function readPrStates(refs: readonly PrRef[]): Promise<Map<string, PrState>> {
  if (refs.length === 0) return Promise.resolve(new Map());
  return githubOperation(
    "subscriptions prune",
    () => graphqlStates(refs),
    () => restStates(refs),
  );
}
