import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { mkdir, rm, writeFile } from "./guarded-fs.mts";
import { resolveRepoStateDir } from "./base.mts";
import type { MergeMethod } from "../config/merge-method.mts";

/**
 * The one merge method a repository allows, learned when `apply merge --merge-action default`
 * could not read its asynchronous status. Open schema: readers ignore unknown fields.
 */
export interface RepoMergeMethodRecord {
  method: MergeMethod;
  reason: string;
  recordedAt: number;
}
type Key = { owner: string; repo: string };
const path = (key: Key) => join(resolveRepoStateDir(key), "merge-method.json");

/** An unreadable or malformed file counts as no cache; the next call re-reads the settings. */
export async function readRepoMergeMethod(key: Key): Promise<RepoMergeMethodRecord | null> {
  try {
    const parsed = JSON.parse(await readFile(path(key), "utf8")) as Partial<RepoMergeMethodRecord>;
    return parsed !== null &&
      typeof parsed === "object" &&
      typeof parsed.method === "string" &&
      ["merge", "squash", "rebase"].includes(parsed.method)
      ? (parsed as RepoMergeMethodRecord)
      : null;
  } catch {
    return null;
  }
}

export async function writeRepoMergeMethod(key: Key, record: RepoMergeMethodRecord): Promise<void> {
  await mkdir(resolveRepoStateDir(key), { recursive: true });
  await writeFile(path(key), `${JSON.stringify(record)}\n`, "utf8");
}

export async function clearRepoMergeMethod(key: Key): Promise<void> {
  await rm(path(key), { force: true });
}
