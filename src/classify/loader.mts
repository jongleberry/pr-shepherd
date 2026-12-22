import { readdirSync, realpathSync, statSync } from "node:fs";
import { join, dirname, extname, basename, resolve } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import type { ClassifyRule } from "./types.mts";
import { STANDARD_RULES } from "./standard/index.mts";

export interface LoadedRule {
  name: string;
  file: string;
  rule: ClassifyRule;
}

const CLASSIFICATION_DIR = ".pr-shepherd/classification";
const VALID_EXTENSIONS = new Set([".ts", ".mts", ".mjs", ".js"]);

/**
 * Rule files from the nearest classification directory at or above `cwd`, then the user-level
 * ones in `$HOME`, which apply to every working directory like the user-level config file does.
 */
export function discoverRuleFiles(cwd: string): string[] {
  const home = resolve(homedir());
  const homeDir = join(home, CLASSIFICATION_DIR);
  const nearest = nearestClassificationDir(resolve(cwd), home);
  const dirs = [nearest, homeDir].filter(
    (dir) => dir !== undefined && isDirectory(dir),
  ) as string[];
  // `$HOME` can be a symlink while cwd is a real path, so one directory can have two names.
  const [first, second] = dirs;
  const same = first && second && realpathSync(first) === realpathSync(second);
  return (same ? [homeDir] : dirs).flatMap(collectRuleFiles);
}

function nearestClassificationDir(startDir: string, home: string): string | undefined {
  let current = startDir;
  while (true) {
    const candidate = join(current, CLASSIFICATION_DIR);
    if (isDirectory(candidate)) return candidate;
    if (current === home || current === dirname(current)) return undefined;
    current = dirname(current);
  }
}

function isDirectory(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

function collectRuleFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => !name.startsWith("_") && !name.startsWith("."))
    .filter((name) => VALID_EXTENSIONS.has(extname(name)))
    .map((name) => join(dir, name))
    .sort();
}

const ruleCache = new Map<string, LoadedRule[]>();

export async function loadRules(files: string[]): Promise<LoadedRule[]> {
  if (files.length === 0) return [];
  const cacheKey = [...files].sort((a, b) => a.localeCompare(b)).join("\0");
  const cached = ruleCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const rules: LoadedRule[] = [];
  for (const file of files) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const mod = (await import(pathToFileURL(file).href)) as { default?: unknown };
      if (typeof mod.default !== "function") {
        process.stderr.write(
          `pr-shepherd: classification rule ${file}: default export is not a function — skipped\n`,
        );
        continue;
      }
      const name = basename(file).replace(/\.[^.]+$/, "");
      rules.push({ name, file, rule: mod.default as ClassifyRule });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(
        `pr-shepherd: classification rule ${file}: failed to load: ${msg} — skipped\n`,
      );
    }
  }
  ruleCache.set(cacheKey, rules);
  return rules;
}

/** Bundled rules enabled by `classify.standard`, named `standard:<rule>`. */
function standardRules(names: readonly string[]): LoadedRule[] {
  return names.flatMap((name) => {
    const rule = STANDARD_RULES[name];
    return rule === undefined
      ? []
      : [{ name: `standard:${name}`, file: `pr-shepherd:standard/${name}`, rule }];
  });
}

/** Project and user-level `.pr-shepherd/classification/` rules followed by the enabled bundled rules. */
export async function loadClassifyRules(
  cwd: string,
  standardRuleNames: readonly string[] = [],
): Promise<LoadedRule[]> {
  const local = await loadRules(discoverRuleFiles(cwd));
  return [...local, ...standardRules(standardRuleNames)];
}

/** Reset the rule cache — for use in tests. */
export function _resetRuleCache(): void {
  ruleCache.clear();
}
