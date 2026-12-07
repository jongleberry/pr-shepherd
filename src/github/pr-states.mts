import { graphql } from "./client.mts";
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

type StatesResponse = Record<string, { pullRequest?: { state?: string } | null } | null>;

async function graphqlStates(refs: readonly PrRef[]): Promise<Map<string, PrState>> {
  const states = new Map<string, PrState>();
  for (let start = 0; start < refs.length; start += CHUNK) {
    const chunk = refs.slice(start, start + CHUNK);
    const declarations = chunk.map((_, i) => `$o${i}: String!, $n${i}: String!, $p${i}: Int!`);
    const fields = chunk.map(
      (_, i) =>
        `r${i}: repository(owner: $o${i}, name: $n${i}) { pullRequest(number: $p${i}) { state } }`,
    );
    const vars = Object.fromEntries(
      chunk.flatMap(({ owner, repo, pr }, i) => [
        [`o${i}`, owner],
        [`n${i}`, repo],
        [`p${i}`, pr],
      ]),
    );
    // An inaccessible repository or PR comes back null with a partial error: left unread.
    const { data } = await graphql<StatesResponse>(
      `query(${declarations.join(", ")}) { ${fields.join(" ")} }`,
      vars,
      { allowPartialData: true },
    );
    chunk.forEach((ref, i) => {
      const state = asState(data[`r${i}`]?.pullRequest?.state);
      if (state) states.set(prKey(ref), state);
    });
  }
  return states;
}

async function restStates(refs: readonly PrRef[]): Promise<Map<string, PrState>> {
  const states = new Map<string, PrState>();
  for (const ref of refs) {
    const path = `/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/pulls/${ref.pr}`;
    try {
      const pull = await rest<{ state?: string; merged_at?: string | null }>("GET", path);
      const state = pull.merged_at ? "MERGED" : asState(pull.state?.toUpperCase());
      if (state) states.set(prKey(ref), state);
    } catch {
      // An unreadable PR stays unknown, so its subscriptions are kept.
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
