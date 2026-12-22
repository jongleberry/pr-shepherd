import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discoverRuleFiles } from "./loader.mts";

let tmpDir: string;
let homeDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "prs-classify-test-"));
  homeDir = mkdtempSync(join(tmpdir(), "prs-classify-home-"));
  vi.stubEnv("HOME", homeDir);
  vi.stubEnv("USERPROFILE", homeDir);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(tmpDir, { recursive: true, force: true });
  rmSync(homeDir, { recursive: true, force: true });
});

describe("discoverRuleFiles — user-level rules", () => {
  function writeRule(root: string, name: string): string {
    const dir = join(root, ".pr-shepherd", "classification");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, name);
    writeFileSync(file, "export default () => null;");
    return file;
  }

  it("loads home rules when cwd is outside the home directory", () => {
    const homeRule = writeRule(homeDir, "personal.mjs");
    expect(discoverRuleFiles(tmpDir)).toEqual([homeRule]);
  });

  it("loads home rules after the project's rules, inside and outside the home directory", () => {
    const homeRule = writeRule(homeDir, "a-personal.mjs");
    const outsideRule = writeRule(tmpDir, "project.mjs");
    const insideRepo = join(homeDir, "repo");
    const insideRule = writeRule(insideRepo, "project.mjs");
    expect(discoverRuleFiles(tmpDir)).toEqual([outsideRule, homeRule]);
    expect(discoverRuleFiles(insideRepo)).toEqual([insideRule, homeRule]);
  });

  it("lists home rules once when home is the nearest directory", () => {
    const homeRule = writeRule(homeDir, "personal.mjs");
    const nested = join(homeDir, "repo");
    mkdirSync(nested);
    expect(discoverRuleFiles(nested)).toEqual([homeRule]);
    expect(discoverRuleFiles(homeDir)).toEqual([homeRule]);
  });

  it("lists home rules once when $HOME is a symlink and cwd is a real path", () => {
    writeRule(homeDir, "personal.mjs");
    const link = join(tmpDir, "home-link");
    symlinkSync(homeDir, link, "dir");
    vi.stubEnv("HOME", link);
    vi.stubEnv("USERPROFILE", link);
    expect(discoverRuleFiles(realpathSync(homeDir))).toEqual([
      join(link, ".pr-shepherd", "classification", "personal.mjs"),
    ]);
  });

  it("uses only the nearest project directory", () => {
    writeRule(tmpDir, "outer.mjs");
    const nested = join(tmpDir, "nested");
    const inner = writeRule(nested, "inner.mjs");
    expect(discoverRuleFiles(nested)).toEqual([inner]);
  });
});
