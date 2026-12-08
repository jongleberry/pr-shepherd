import { scopedCanonicalRepos } from "./auth-target.mts";
import { restWithRateLimit } from "./rest-http.mts";

interface Repo {
  owner: string;
  name: string;
}

/**
 * How long one answer is reused across commands. The MCP server's long-lived process asks again
 * after this, so a repository that moves while it runs is followed on a later call.
 */
const TTL_MS = 5 * 60 * 1000;

const canonical = new Map<string, { at: number; repo: Promise<Repo> }>();

/** The answer, and whether GitHub gave it; a fallback is not reused by later commands. */
async function lookup(repo: Repo, remote: string): Promise<{ repo: Repo; answered: boolean }> {
  let fullName: unknown;
  try {
    const { data } = await restWithRateLimit<{ full_name?: unknown }>(
      "GET",
      `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`,
      undefined,
      { userToken: true },
    );
    fullName = data.full_name;
  } catch {
    // Any failure (not found, no access, an outage, a network error or timeout, an unreadable
    // body, no user token) keeps the remote's name. Commands that need GitHub report the failure
    // from their own requests, and local-only commands, such as `clean`, still work.
    return { repo, answered: false };
  }
  const [owner, name, ...rest] = typeof fullName === "string" ? fullName.split("/") : [];
  if (!owner || !name || rest.length > 0) return { repo, answered: false };
  if (owner === repo.owner && name === repo.name) return { repo, answered: true };
  process.stderr.write(
    `pr-shepherd: the \`${remote}\` remote names ${repo.owner}/${repo.name}, which GitHub now serves as ${owner}/${name}; using ${owner}/${name}. Update the remote with \`git remote set-url ${remote} <new URL>\`.\n`,
  );
  return { repo: { owner, name }, answered: true };
}

/**
 * The repository's current `owner/name` on GitHub, for a name read from a git remote. GitHub
 * redirects a renamed or transferred repository's REST route, so the lookup follows a move the
 * remote URL has not caught up with. It uses the user's token: a GitHub App is chosen by owner,
 * and the old owner may not have the app installed. One command (a CLI run, or one MCP or library
 * call) keeps its first answer; a later command reuses an answer GitHub gave for up to `TTL_MS`.
 * It never rejects: when GitHub cannot answer, the remote's own name is used.
 */
export function canonicalRepo(repo: Repo, remote = "origin"): Promise<Repo> {
  const key = `${repo.owner}/${repo.name}`.toLowerCase();
  const pinned = scopedCanonicalRepos();
  const held = pinned?.get(key);
  if (held) return held;
  const now = Date.now();
  const known = canonical.get(key);
  let answer: Promise<Repo>;
  if (known && now - known.at < TTL_MS) {
    answer = known.repo;
  } else {
    const looked = lookup(repo, remote);
    answer = looked.then((result) => result.repo);
    canonical.set(key, { at: now, repo: answer });
    void looked.then((result) => {
      if (!result.answered) canonical.delete(key);
    });
  }
  pinned?.set(key, answer);
  return answer;
}
