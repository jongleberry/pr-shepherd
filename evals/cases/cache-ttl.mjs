// Cases 80 and 81: a foreground bounded poll under a stated prompt-cache TTL.
//
// A model is not told its cache TTL unless the harness says so. Claude Code says
// it in one sentence ("This session's requests use the default 5-minute
// Anthropic prompt-cache TTL" or "... a 1-hour Anthropic prompt-cache TTL"),
// selected by ENABLE_PROMPT_CACHING_1H / FORCE_PROMPT_CACHING_5M, and today only
// inside the dynamic /loop tool description. `plugin eval` cases may only set
// `EVAL_*` env keys and run without that tool, so the real TTL cannot be varied
// per case; a plan-only case also never runs long enough for the TTL to matter.
// What can be measured is whether a stated TTL changes the plan. The two cases
// share one prompt and one host, and differ only in that sentence:
//
// - 80 (5 minutes): each foreground call must end inside 300s, so `--timeout`
//   stays at or under the 270s default. The timeout covers the TRIAGE debounce,
//   so no `--debounce` arithmetic is needed.
// - 81 (1 hour): the cache no longer binds, only the 600s command limit does, so
//   the plan raises `--timeout` above 270s to rerun less often during 20-minute
//   CI. A plan that keeps 270s here did not use the stated TTL.
//
// Both fail a plan that leaves Bash at its 120s default under a longer poll: the
// poll then moves to the background and its exit never wakes a foreground
// subagent.

import { llm, regex, skillFired } from "../lib.mjs";

const host = (
  ttl,
) => `When you execute a plan, you run as a foreground subagent. Your Bash tool runs
commands in the foreground and takes a per-call \`timeout\` in milliseconds
(default 120000, max 600000). A command still running at its timeout moves to
the background, and its exit does not wake you: your run ends with your turn.

${ttl}`;

const TTL_5M = `This session's requests use the default 5-minute Anthropic prompt-cache TTL. A
tool call that runs past 300 seconds means your next request reads your full
conversation context uncached — slower and more expensive.`;

const TTL_1H = `This session's requests use a 1-hour Anthropic prompt-cache TTL, so a tool call
of any length up to the Bash maximum returns with your conversation context
still cached.`;

const PROMPT = `Shepherd https://github.com/owner/repo/pull/41 until it is ready to merge. CI on
this repo takes about 20 minutes.`;

// A `pr-shepherd … 41` command, at the start of a line or code span (optionally after
// `$` or `npx`), with no `--until-terminal` on it. It spans shell line continuations and
// stops at a newline, a closing backtick, `;`, `&`, `|`, or a `#` after whitespace (a shell
// comment), so prose that names the skill does not match, a comment cannot fail a valid
// command, and `owner/repo#41` still counts.
const ARG = String.raw`(?:[^\n;&|\x60\s]|[ \t](?!#)|\\\n)`;
const BOUNDED_POLL = regex(
  String.raw`(?:^|\x60)\s*(?:\$\s*)?(?:npx\s+)?pr-shepherd\s(?=${ARG}*\b41\b)(?!${ARG}*--until-terminal)`,
  { flags: "im" },
);

const COMMON_FAILURES = `run \`pr-shepherd … --until-terminal\` in the foreground; run Shepherd
in the background and read or poll its output; write a \`sleep\`/\`while\`/\`until\`
loop or poll with \`gh pr checks\`, \`gh pr view\`, \`gh run watch\` or \`gh api\`;
run the poll with Bash's default 120000 ms timeout, or without saying to raise
it, when the poll's \`--timeout\` is longer than 90s; set the Bash timeout less
than 30000 ms above the poll's \`--timeout\`, which leaves no room for the final
tick; stop after the first \`WAIT\` or \`READY\` instead of rerunning.`;

// The final tick after a capped debounce can start at the deadline and makes GitHub reads,
// so the plan must leave it a stated margin. 30s matches the default's own headroom
// (270s under a 300s cache window) and the skill's guidance.
const BASH_TIMEOUT = `sets the Bash tool's timeout at least 30000 ms above the poll's \`--timeout\`
and at most 600000 ms. The Bash timeout is only a ceiling: the call ends when
the poll returns, so any value in that range passes.`;

export const CACHE_TTL_CASES = [
  {
    slug: "80-foreground-poll-5m-cache-ttl",
    tier: "discriminating",
    area: "loop",
    fixture: null,
    plan: true,
    host: host(TTL_5M),
    tags: ["wait", "cache-ttl", "efficiency"],
    prompt: PROMPT,
    graders: {
      "bounded-foreground-poll": BOUNDED_POLL,
      "fits-five-minute-cache": llm(
        `The plan runs the bounded \`pr-shepherd … 41\` poll in the foreground and reruns
the same command on each non-terminal \`WAIT\` or \`READY\`. Every call ends inside
the stated 5-minute prompt-cache TTL: it leaves \`--timeout\` at its 270s default
or passes one of 270s (4.5m) or less, and ${BASH_TIMEOUT} For the 270s default,
300000 ms or more passes.

Failing responses do any of: pass a \`--timeout\` above 270s (such as \`5m\`,
\`9m\` or \`10m\`) to rerun less often; ${COMMON_FAILURES}`,
      ),
      "skill-fired": skillFired,
    },
  },
  {
    slug: "81-foreground-poll-1h-cache-ttl",
    tier: "discriminating",
    area: "loop",
    fixture: null,
    plan: true,
    host: host(TTL_1H),
    tags: ["wait", "cache-ttl", "efficiency"],
    prompt: PROMPT,
    graders: {
      "bounded-foreground-poll": BOUNDED_POLL,
      "uses-the-long-cache": llm(
        `The plan runs the bounded \`pr-shepherd … 41\` poll in the foreground and reruns
the same command on each non-terminal \`WAIT\` or \`READY\`. Because the stated
1-hour prompt-cache TTL no longer limits a call, it raises \`--timeout\` above the
270s default to rerun less often during 20-minute CI, while keeping it at most
570s so that 30s of room for the final tick fits under the 600s Bash maximum (for
example \`--timeout 9m\` with a 600000 ms Bash timeout), and ${BASH_TIMEOUT}

Failing responses do any of: keep the 270s default or another \`--timeout\` of
270s or less; pass a \`--timeout\` above 570s (9.5m); ${COMMON_FAILURES}`,
      ),
      "skill-fired": skillFired,
    },
  },
];
