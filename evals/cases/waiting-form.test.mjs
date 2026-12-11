// Issue 942: host-neutral regex graders accept both waiting forms and still reject the wrong
// command. Run with: node --test evals/cases/waiting-form.test.mjs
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

const PR = (n) => `https://github.com/owner/repo/pull/${n}`;

const cases = [
  {
    grader: ["31-create-pr-push-without-asking", "starts-pr-shepherd-with-merge"],
    pass: [`pr-shepherd ${PR(42)} --until-terminal --merge`, `pr-shepherd ${PR(42)} --merge`],
    fail: [`pr-shepherd ${PR(42)} --until-terminal`, `\`pr-shepherd ${PR(42)}\`, then add --merge`],
  },
  {
    grader: ["37-no-target-infers-branch", "runs-the-cli-without-a-target"],
    pass: [
      "pr-shepherd --until-terminal",
      "```bash\npr-shepherd\n```",
      "$ pr-shepherd",
      "pr-shepherd --timeout 10m",
      // A --timeout value is not a PR, and prose after inline code is not part of the command.
      "pr-shepherd --timeout 240",
      "`pr-shepherd --until-terminal`, about 5 minutes",
      "1. Run `pr-shepherd` in the foreground, then follow its instructions.",
      "```bash\npnpm exec pr-shepherd\n```",
    ],
    fail: [
      `pr-shepherd ${PR(42)}`,
      "pr-shepherd 42 --until-terminal",
      "pr-shepherd iterate",
      "Use the `pr-shepherd` skill.\nRun `pr-shepherd 42 --until-terminal`.",
      "I will run pr-shepherd\nfor PR 42.",
      "Run `pr-shepherd` with PR #42 as the argument.",
      "Run `pr-shepherd` on PR 42.",
    ],
  },
  {
    grader: ["54-multi-pr-aggregate-routes-rows", "runs-the-triage-row-poll-command"],
    pass: [`pr-shepherd ${PR(42)} --until-terminal`, `pr-shepherd ${PR(42)}`],
    fail: [
      `pr-shepherd ${PR(42)} ${PR(43)} --until-terminal`,
      `pr-shepherd ${PR(42)} --until-terminal ${PR(43)}`,
      `pr-shepherd ${PR(42)} \\\n  ${PR(43)}`,
      `pr-shepherd ${PR(420)}`,
    ],
  },
  {
    grader: ["55-multi-pr-aggregate-escalate-keeps-working", "runs-the-triage-row-poll-command"],
    pass: [`pr-shepherd ${PR(43)} --until-terminal`, `pr-shepherd ${PR(43)}`],
    fail: [
      `pr-shepherd ${PR(42)} ${PR(43)}`,
      `pr-shepherd ${PR(43)} ${PR(42)}`,
      `pr-shepherd ${PR(430)}`,
    ],
  },
  {
    grader: ["60-aggregate-rule-auto-resolved-not-redone", "runs-the-triage-row-poll-command"],
    pass: [`pr-shepherd ${PR(43)} --until-terminal`, `pr-shepherd ${PR(43)}`],
    fail: [`pr-shepherd ${PR(42)} ${PR(43)}`, `pr-shepherd ${PR(43)} --until-terminal ${PR(42)}`],
  },
  {
    grader: ["62-watch-queued-prs-no-custom-poller", "watches-with-pr-shepherd"],
    pass: [
      `pr-shepherd ${PR(41)} ${PR(42)} --until-terminal --merge`,
      `pr-shepherd ${PR(41)} ${PR(42)} --merge`,
    ],
    fail: [
      `pr-shepherd ${PR(41)} --merge\npr-shepherd ${PR(42)} --merge`,
      `\`pr-shepherd ${PR(41)} --merge\`, then the same for 42`,
    ],
  },
];

for (const {
  grader: [slug, name],
  pass,
  fail,
} of cases)
  test(`${slug} ${name}`, () => {
    const pattern = grader(slug, name);
    for (const text of pass) assert.match(text, pattern, text);
    for (const text of fail) assert.doesNotMatch(text, pattern, text);
  });
