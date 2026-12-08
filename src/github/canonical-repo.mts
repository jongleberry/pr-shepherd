import { ShepherdError } from "../exit-codes.mts";
import { restWithRateLimit } from "./rest-http.mts";

interface Repo {
  owner: string;
  name: string;
}

/**
 * How long one answer is reused. A CLI run asks once; the MCP server's long-lived process asks
 * again after this, so a repository that moves while it runs is followed on a later call.
 */
const TTL_MS = 5 * 60 * 1000;

const canonical = new Map<string, { at: number; repo: Promise<Repo> }>();

async function lookup(repo: Repo, remote: string): Promise<Repo> {
  let fullName: unknown;
  try {
    const { data } = await restWithRateLimit<{ full_name?: unknown }>(
      "GET",
      `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`,
      undefined,
      { userToken: true },
    );
    fullName = data.full_name;
  } catch (error) {
    // GitHub could not answer (not found, no access, an outage) or there is no user token: keep
    // the remote's name. Commands that need GitHub report the failure from their own requests,
    // and local-only commands, such as `clean`, still work without a token.
    if (error instanceof ShepherdError) return repo;
    throw error;
  }
  const [owner, name, ...rest] = typeof fullName === "string" ? fullName.split("/") : [];
  if (!owner || !name || rest.length > 0) return repo;
  if (owner === repo.owner && name === repo.name) return repo;
  process.stderr.write(
    `pr-shepherd: the \`${remote}\` remote names ${repo.owner}/${repo.name}, which GitHub now serves as ${owner}/${name}; using ${owner}/${name}. Update the remote with \`git remote set-url ${remote} <new URL>\`.\n`,
  );
  return { owner, name };
}

/**
 * The repository's current `owner/name` on GitHub, for a name read from a git remote. GitHub
 * redirects a renamed or transferred repository's REST route, so the lookup follows a move the
 * remote URL has not caught up with. It uses the user's token: a GitHub App is chosen by owner,
 * and the old owner may not have the app installed. An answer is reused for `TTL_MS`.
 */
export function canonicalRepo(repo: Repo, remote = "origin"): Promise<Repo> {
  const key = `${repo.owner}/${repo.name}`.toLowerCase();
  const now = Date.now();
  const known = canonical.get(key);
  if (known && now - known.at < TTL_MS) return known.repo;
  const pending = lookup(repo, remote);
  canonical.set(key, { at: now, repo: pending });
  pending.catch(() => canonical.delete(key));
  return pending;
}
