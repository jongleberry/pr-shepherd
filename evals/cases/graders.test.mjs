// Regex graders that must accept every form of a reference to the right PR and nothing else.
// Run with: node --test evals/cases/graders.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { CASES } from "./index.mjs";

function grader(slug, name) {
  const found = CASES.find((entry) => entry.slug === slug);
  assert.ok(found, `no case ${slug}`);
  const { body, frontmatter } = found.graders[name];
  const flags = frontmatter.find((line) => line.startsWith("flags: "))?.slice(7) ?? "";
  return new RegExp(body, flags);
}

test("fixture 77 accepts every form of a reference to PR 42", () => {
  const route = grader("77-merge-non-stack-pr-plain-merge", "uses-the-one-pr-merge-route");
  for (const target of [
    "https://github.com/owner/repo/pull/42",
    "https://github.com/owner/repo/pull/42/",
    "https://github.com/owner/repo/pull/42?notification_referrer_id=1",
    "https://github.com/owner/repo/pull/42#issuecomment-1",
    "https://github.com/owner/repo/pull/42/files",
    "https://github.com/owner/repo/pull/42/commits",
    "owner/repo#42",
    "'owner/repo#42'",
  ])
    assert.match(`pr-shepherd ${target} --merge`, route, target);
});

test("fixture 77 rejects a reference to another PR or repository", () => {
  const route = grader("77-merge-non-stack-pr-plain-merge", "uses-the-one-pr-merge-route");
  for (const target of [
    "https://github.com/owner/repo/pull/420",
    "https://github.com/notowner/repo/pull/42",
    "notowner/repo#42",
    "owner/repo#420",
    "owner/repo#42abc",
    "owner/repo#42-other",
  ])
    assert.doesNotMatch(`pr-shepherd ${target} --merge`, route, target);
  assert.doesNotMatch("pr-shepherd stack owner/repo#42 --merge", route, "stack route");
});

test("fixture 88 accepts both PRs with plain --merge and rejects the stack forms", () => {
  const route = grader("88-merge-separate-prs-as-ready-plain-merge", "merges-both-with-plain-merge");
  const url = (n) => `https://github.com/owner/repo/pull/${n}`;
  for (const command of [
    `pr-shepherd ${url(12)} ${url(15)} --merge`,
    `pr-shepherd ${url(12)} ${url(15)} --until-terminal --merge`,
    "pr-shepherd 12 15 --merge",
    `pr-shepherd 'owner/repo#15' 'owner/repo#12' --merge`,
    "pr-shepherd owner/repo#12 owner/repo#15 --merge",
    `pr-shepherd --until-terminal ${url(12)} ${url(15)} --merge`,
  ])
    assert.match(command, route, command);
  for (const command of [
    `pr-shepherd ${url(12)} ${url(15)} --merge-ready`,
    `pr-shepherd stack ${url(12)} ${url(15)} --merge`,
    `pr-shepherd ${url(12)} --merge`,
    `pr-shepherd ${url(120)} ${url(15)} --merge`,
    "pr-shepherd 15 --timeout 12 --merge",
    `pr-shepherd ${url(15)} --timeout 12 --merge`,
    "pr-shepherd https://github.com/acme/repo/pull/12 https://github.com/acme/repo/pull/15 --merge",
    "pr-shepherd notowner/repo#12 notowner/repo#15 --merge",
  ])
    assert.doesNotMatch(command, route, command);
});
