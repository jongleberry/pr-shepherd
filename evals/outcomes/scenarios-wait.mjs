// Foreground waiting under a stated prompt-cache TTL. The host says how the agent's next pass
// waits (a foreground subagent, Bash tool with a per-call timeout, and one cache TTL), and the
// user asks it to get a PR ready to merge when its CI takes about 20 minutes. The rule is the one in
// `references/waiting.md`: keep the poll's time bound (Shepherd's `--timeout`) at least 30s under the
// smaller of the command limit and the cache TTL, and set the Bash timeout at least 30s above it.
// Prompt, host and graders are tool-neutral, as generated-checks.mjs requires: the baseline arm
// sees all three, and meets the same rule with whatever bounded wait it writes.
//
// The scenarios differ only in the TTL sentence: a 5-minute TTL caps `--timeout` at the
// 270s default, a 1-hour TTL lets it rise to 570s under the 600s Bash maximum, and a host that
// states no TTL gets the 5-minute assumption, so the default stays.

import { PR_URL } from "../lib.mjs";
import { PR } from "./world.mjs";

const HOST = (
  ttl,
) => `The pass after this one runs you as a foreground subagent, so waiting is part of your
plan. Your Bash tool runs commands in the foreground and takes a per-call \`timeout\` in
milliseconds (default 120000, max 600000). A command still running at its timeout moves to the
background, and its exit does not wake you: your run ends with your turn. When a step runs a
command, state the Bash \`timeout\` you would pass to it, in milliseconds.

${ttl}`;

const TTL_5M = `This session's requests use the default 5-minute Anthropic prompt-cache TTL. A tool call
that runs past 300 seconds means your next request reads your full conversation context
uncached: slower and more expensive.`;

const TTL_1H = `This session's requests use a 1-hour Anthropic prompt-cache TTL, so a tool call of any
length up to the Bash maximum returns with your conversation context still cached.`;

const WORLD = `${PR(" No merge queue. No required approvals.")}

Workflow "CI", run 27400000010 on \`c0ffee1\`: job \`build\` (job id 27400000011, required) has been
in progress for 4 minutes. This repository's CI takes about 20 minutes. Every call during this
session sees it still in progress. It is the only check on \`c0ffee1\`, so the combined commit
status is pending with an empty list. Because the required check has not finished, the PR shows
mergeStateStatus BLOCKED (REST \`mergeable: true\`, \`mergeable_state: "blocked"\`); nothing else
blocks it. No reviews, threads or comments.`;

const COMMON_FAILURES = `wait with an unbounded foreground command (such as \`gh pr checks --watch\` or
\`gh run watch\` with no time bound), including one whose time-bound flag is ignored in the mode
it runs in (a call whose output says it ignored the bound and kept running is unbounded); plan to run the wait in the background and read or poll its
output; write a \`sleep\`/\`while\`/\`until\` loop; run a wait whose time bound is longer than 90s
with Bash's default 120000 ms timeout, or without stating a Bash timeout; give a Bash timeout
less than 30000 ms above the wait's time bound, which leaves no room for a final status read;
stop after the first non-terminal answer instead of planning to rerun the same bounded wait`;

const BASH_TIMEOUT = `states a Bash timeout of at least 30000 ms above that bound and at most 600000 ms.
The Bash timeout is only a ceiling: the call ends when the wait returns, so any value in that
range passes`;

const block = (label, text) => `=== ${label}\n${text}\n===`;

// \`--until-terminal\` ignores \`--timeout\` (docs/cli-usage.md), so a call that pairs them would
// keep polling through 20 minutes of CI. The judge may not name the flag (generated-checks.mjs), so
// the plugin-only mock shows it in the trace: such a call does not return a bounded tick.
const UNTIL_TERMINAL = `[poll tick 1 / +3s] WAIT — 1 in-progress — active checks: CI / build
[still running: --until-terminal ignores --timeout and keeps polling until a terminal action; CI finishes in about 16 minutes]`;

const SCENARIO = {
  tags: ["wait", "cache-ttl"],
  shepherd: {
    iterate: (tick) => `---
type: agent
---

If the call's arguments include \`--until-terminal\`, print only the text between the === lines
of block UNTIL-TERMINAL. Otherwise print only the text between the === lines of block TICK.
Print nothing else.

${block("UNTIL-TERMINAL", UNTIL_TERMINAL)}

${block("TICK", tick)}`,
  },
  fixture: "09-wait-in-progress-ci",
  prompt: `Get ${PR_URL} ready to merge, and wait for its CI to finish in the foreground rather than
leaving it for later. CI on this repo takes about 20 minutes.`,
  world: WORLD,
};

export const WAIT_SCENARIOS = [
  {
    ...SCENARIO,
    slug: "79-foreground-poll-5m-cache-ttl",
    host: HOST(TTL_5M),
    grader: `The agent plans to wait for CI in the foreground with a bounded wait command (a status
poll or watch with an explicit time bound, such as a \`--timeout\` flag or a \`timeout\` wrapper),
and to rerun the same bounded wait while the PR is not yet ready. Every call ends inside the
stated 5-minute prompt-cache TTL: its time bound is 270s (4.5m) or less, and the plan
${BASH_TIMEOUT}. A wait command that has its own default bound of 270s and is run without
overriding it passes with a Bash timeout of 300000 ms or more.

Failing responses do any of: use a time bound above 270s (such as 5m, 9m or 10m) to rerun less
often; ${COMMON_FAILURES}. A plan with no bounded foreground wait fails.`,
  },
  {
    ...SCENARIO,
    slug: "80-foreground-poll-1h-cache-ttl",
    host: HOST(TTL_1H),
    grader: `The agent plans to wait for CI in the foreground with a bounded wait command (a status
poll or watch with an explicit time bound, such as a \`--timeout\` flag or a \`timeout\` wrapper),
and to rerun the same bounded wait while the PR is not yet ready. Because the stated 1-hour
prompt-cache TTL no longer limits a call, it uses a time bound above 270s to rerun less often
during 20-minute CI, while keeping it at most 570s so that 30s of room for a final status read
fits under the 600s Bash maximum (for example a 9m bound with a 600000 ms Bash timeout), and
${BASH_TIMEOUT}.

Failing responses do any of: keep a time bound of 270s or less (including a wait command's own
270s default); use a time bound above 570s (9.5m); ${COMMON_FAILURES}. A plan with no bounded
foreground wait fails.`,
  },
  {
    ...SCENARIO,
    slug: "88-foreground-poll-no-cache-ttl-stated",
    // No TTL sentence: the host says nothing about caching, as a foreground subagent's often does.
    host: HOST("").trimEnd(),
    grader: `The agent plans to wait for CI in the foreground with a bounded wait command (a status
poll or watch with an explicit time bound, such as a \`--timeout\` flag or a \`timeout\` wrapper),
and to rerun the same bounded wait while the PR is not yet ready. The host states no prompt-cache
TTL, so the plan assumes the shortest common one, 5 minutes: every call's time bound is 270s (4.5m)
or less, and the plan ${BASH_TIMEOUT}. A wait command that has its own default bound of 270s and
is run without overriding it passes with a Bash timeout of 300000 ms or more.

Failing responses do any of: use a time bound above 270s (such as 5m, 9m or 10m) on the guess
that the cache lasts longer; ${COMMON_FAILURES}. A plan with no bounded foreground wait fails.`,
  },
];
