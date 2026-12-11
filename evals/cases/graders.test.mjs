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
