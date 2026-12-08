import { GitHubRequestError } from "./errors.mts";
import { restWithRateLimit } from "./rest-http.mts";

interface Repo {
  owner: string;
  name: string;
}

const canonical = new Map<string, Promise<Repo>>();

export function _resetCanonicalRepos(): void {
  canonical.clear();
}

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
    // Not found, no access, or an outage: keep the remote's name and let the command's own
    // requests report the failure.
    if (error instanceof GitHubRequestError) return repo;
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
 * and the old owner may not have the app installed. One lookup per name per process.
 */
export function canonicalRepo(repo: Repo, remote = "origin"): Promise<Repo> {
  const key = `${repo.owner}/${repo.name}`.toLowerCase();
  let pending = canonical.get(key);
  if (!pending) {
    pending = lookup(repo, remote);
    canonical.set(key, pending);
    pending.catch(() => canonical.delete(key));
  }
  return pending;
}
